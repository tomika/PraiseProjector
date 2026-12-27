import { isLightColour, readableTextColour } from "../../chordpro/text-colour";
import { TextMeasurer } from "./TextMeasurer";
import { cssFontFamily } from "../../common/system-fonts";
import { qrCodeCacheService } from "../services/QRCodeCacheService";
import type { MessageDocument } from "../../common/message-document";
import { layoutMessage, type MessageFontMeasurer, type MessageFragment, type MessageLayout } from "./messageLayout";
import { divideMessage, wholeMessageMinimumSize, type MessagePartsInput } from "./messageParts";

export interface RenderSettings {
  /** The text with formatting of its own (a formatted message); drawn instead of the plain text. */
  formattedText?: MessageDocument;
  /** A message kept in one picture: its font may become as small as can still be read (`wholeMessageMinimumSize`). */
  wholeMessage?: boolean;
  lineColours?: (string | null)[];
  /** Contrast the line colours are moved to (`textColourContrast`); omitted = the saved one. */
  textColourContrast?: number;
  /** How opaque the band behind the text is over a background picture (0–1; omitted = none). */
  textBandOpacity?: number;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  alignment: "left" | "center" | "right";
  textColor: string;
  bgColor: string;
  textBorderColor: string;
  textBorderWidth: number;
  textShadowEnabled: boolean;
  textShadowOffset: number;
  textShadowBlur: number;
  textShadowColor: string;
  textShadowOpacity: number;
  renderWidth: number;
  renderHeight: number;
  backgroundImageFit: "touchInner" | "touchOuter" | "stretch" | "touchInnerMargins" | "touchOuterMargins" | "stretchMargins";
  // Render margins (percentage)
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  // Font size reduction settings
  checkSectionsProjectable: boolean;

  // Optional QR / web server settings (added so SectionRenderer can embed a QR)
  qrCodeUrl?: string;
  qrCodeX?: number; // Left edge as % of canvas width (0–100)
  qrCodeY?: number; // Top edge as % of canvas height (0–100)
  qrCodeSizePercent?: number; // Size as % of canvas height (5–50)
  webEnabled?: boolean;
  webServerDomainName?: string;
  webServerPort?: number;
}

type RenderArea = Pick<RenderSettings, "renderWidth" | "renderHeight" | "marginLeft" | "marginRight" | "marginTop" | "marginBottom">;

export class SectionRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private textMeasurer: TextMeasurer;

  constructor() {
    this.canvas = document.createElement("canvas");
    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not get 2D context from canvas");
    }
    this.ctx = ctx;
    this.textMeasurer = new TextMeasurer();
  }

  /**
   * Renders a section text to a canvas with the given settings
   */
  renderSection(text: string, settings: RenderSettings, bgImage?: HTMLImageElement | null): HTMLCanvasElement {
    // Setup canvas size
    this.canvas.width = settings.renderWidth;
    this.canvas.height = settings.renderHeight;

    // Clear canvas
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Draw background
    this.drawBackground(settings, bgImage);

    // Draw text if provided
    if (text && text.trim() !== "") {
      // What is behind the text is not known over a picture: as with the text colour, the user's choice, it is
      // taken to be dark for a light text and light for a dark one
      const colourBackdrop = bgImage ? (isLightColour(settings.textColor) ? "#171717" : "#e8e8e8") : undefined;
      if (settings.formattedText) this.drawFormattedText(settings.formattedText, settings, colourBackdrop);
      else this.drawText(text, settings, colourBackdrop);
    }

    // add QR code if enabled (for web display section)
    if (settings.qrCodeUrl) {
      const sizePercent = settings.qrCodeSizePercent ?? 15;
      const qrSize = Math.round(this.canvas.height * (sizePercent / 100));
      const qrX = Math.round(this.canvas.width * ((settings.qrCodeX ?? 85) / 100));
      const qrY = Math.round(this.canvas.height * ((settings.qrCodeY ?? 82) / 100));

      try {
        // Reuse a cached QR raster per URL and draw it scaled as needed.
        qrCodeCacheService.drawToContext(this.ctx, settings.qrCodeUrl, qrX, qrY, qrSize, "M");
      } catch (error) {
        // Non-fatal: skip QR if anything fails
        console.error("SectionRenderer: QR generation failed", error);
      }
    }

    return this.canvas;
  }

  /**
   * Draws the background (color + optional image)
   */
  private drawBackground(settings: RenderSettings, bgImage?: HTMLImageElement | null): void {
    // Fill with background color
    this.ctx.fillStyle = settings.bgColor;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // Draw background image using the configured fit mode.
    if (bgImage) {
      switch (settings.backgroundImageFit) {
        case "stretch":
          this.ctx.drawImage(bgImage, 0, 0, this.canvas.width, this.canvas.height);
          break;
        case "stretchMargins": {
          const renderRect = this.calculateRenderRect(settings);
          if (renderRect.width > 0 && renderRect.height > 0) {
            this.ctx.drawImage(bgImage, renderRect.x, renderRect.y, renderRect.width, renderRect.height);
          }
          break;
        }
        case "touchOuter": {
          const crop = this.calculateCoverSourceRect(bgImage.width, bgImage.height, this.canvas.width, this.canvas.height);
          this.ctx.drawImage(bgImage, crop.x, crop.y, crop.width, crop.height, 0, 0, this.canvas.width, this.canvas.height);
          break;
        }
        case "touchOuterMargins": {
          const renderRect = this.calculateRenderRect(settings);
          if (renderRect.width > 0 && renderRect.height > 0) {
            const crop = this.calculateCoverSourceRect(bgImage.width, bgImage.height, renderRect.width, renderRect.height);
            this.ctx.drawImage(bgImage, crop.x, crop.y, crop.width, crop.height, renderRect.x, renderRect.y, renderRect.width, renderRect.height);
          }
          break;
        }
        case "touchInner":
        case "touchInnerMargins":
        default: {
          const renderRect =
            settings.backgroundImageFit === "touchInnerMargins"
              ? this.calculateRenderRect(settings)
              : { x: 0, y: 0, width: this.canvas.width, height: this.canvas.height };
          if (renderRect.width > 0 && renderRect.height > 0) {
            const letterbox = this.calculateLetterboxRect(bgImage.width, bgImage.height, renderRect.width, renderRect.height);
            this.ctx.drawImage(bgImage, renderRect.x + letterbox.x, renderRect.y + letterbox.y, letterbox.width, letterbox.height);
          }
          break;
        }
      }
    }
  }

  /**
   * Calculates point size based on render area (exact port from C# PointSize property)
   * PointSize = Min(width, height) / 200
   */
  static calculatePointSize(renderWidth: number, renderHeight: number): number {
    return (Math.min(renderWidth, renderHeight) / 200) * 1.4;
  }

  /**
   * Converts user font size (percentage-based) to actual pixel size
   * In C#: ActualFontSize = PointSize * userFontSize
   * The C# GDI+ MeasureString includes line spacing automatically
   * We match that behavior here
   */
  static calculateActualFontSize(userFontSize: number, renderWidth: number, renderHeight: number): number {
    const pointSize = this.calculatePointSize(renderWidth, renderHeight);
    return pointSize * userFontSize;
  }

  /** The size in pixels below which the font is not reduced to make a text fit. */
  private minimumFontSize(
    { wholeMessage, renderWidth, renderHeight }: Pick<RenderSettings, "wholeMessage" | "renderWidth" | "renderHeight">,
    fontSize: number
  ): number {
    return wholeMessage ? wholeMessageMinimumSize(fontSize, renderWidth, renderHeight) : Math.max(6, Math.floor(fontSize * 0.3));
  }

  /**
   * Draws text with optimal font size, outline, and shadow (exact port from C# DrawString + GenerateProjectedImage)
   */
  private drawText(text: string, settings: RenderSettings, colourBackdrop?: string): void {
    // Calculate render rectangle (with margins)
    const renderRect = this.calculateRenderRect(settings);

    // Convert user font size to actual pixel size
    let fontSize = SectionRenderer.calculateActualFontSize(settings.fontSize, settings.renderWidth, settings.renderHeight);

    const minFontSize = this.minimumFontSize(settings, fontSize);

    // Main rendering loop (exact port from C# GenerateProjectedImage)

    while (true) {
      // Build font string for current size
      const fontString = this.buildFontString(settings.fontFamily, fontSize, settings.bold, settings.italic);
      this.ctx.font = fontString;

      // Check if we should attempt rendering with this font size
      // Port of: nMinFontSize >= nFontSize || DetermineNonWordBreakingFont(...) == font
      const shouldTryRender = minFontSize >= fontSize || this.determineNonWordBreakingFont(text, fontSize, settings, renderRect.width);

      if (shouldTryRender) {
        // Measure text height (port of: g.MeasureString(displayText, font, renderRect.Width, format))
        const textHeight = this.measureTextHeight(text, settings.fontFamily, fontSize, settings.bold, settings.italic, renderRect.width);

        // Check if fits or we've reached minimum size
        // Port of: size.Height <= renderRect.Height || --nFontSize < nMinFontSize
        if (textHeight <= renderRect.height || fontSize <= minFontSize) {
          // Render the text and break
          this.renderTextWithFont(text, settings, renderRect, fontSize, colourBackdrop);
          break;
        } else {
          // Decrease font size and continue
          fontSize--;
        }
      } else {
        // Font doesn't pass word-breaking test, decrease size
        fontSize--;
      }

      // Safety check to prevent infinite loop
      if (fontSize < 6) {
        this.renderTextWithFont(text, settings, renderRect, 6, colourBackdrop);
        break;
      }
    }
  }

  /**
   * Draws multiline text (handles line breaks)
   */
  private drawMultilineText(
    lines: readonly { text: string; colour?: string }[],
    x: number,
    y: number,
    maxWidth: number,
    fontFamily: string,
    fontSize: number,
    bold: boolean,
    italic: boolean,
    paint: "fill" | "stroke" | "backdrop",
    fallback: string
  ): void {
    const lineHeight = this.textMeasurer.getLineHeight(fontFamily, fontSize, bold, italic);
    const totalHeight = lines.length * lineHeight;

    // Start from the top of the text block, centered vertically
    // textBaseline is 'middle', so we position at the middle of each line
    let currentY = y - totalHeight / 2 + lineHeight / 2;

    for (const { text, colour } of lines) {
      const trimmedLine = text.trim();
      if (trimmedLine) {
        if (paint === "stroke") {
          this.ctx.strokeText(trimmedLine, x, currentY, maxWidth);
        } else if (paint === "fill") {
          this.ctx.fillStyle = colour ?? fallback;
          this.ctx.fillText(trimmedLine, x, currentY, maxWidth);
        } else {
          const align = this.ctx.textAlign;
          const width = Math.min(maxWidth, this.ctx.measureText(trimmedLine).width);
          const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
          const padding = fontSize * 0.15;
          this.ctx.fillStyle = fallback;
          this.fillBand(left - padding, currentY - lineHeight / 2, width + 2 * padding, lineHeight);
        }
      }
      // Move to next line - this is where line spacing happens
      currentY += lineHeight;
    }
  }

  /** Whole pixels: the half transparent bands of neighbouring lines neither overlap nor leave a gap. */
  private fillBand(x: number, y: number, width: number, height: number): void {
    const [left, top] = [Math.round(x), Math.round(y)];
    this.ctx.fillRect(left, top, Math.round(x + width) - left, Math.round(y + height) - top);
  }

  /**
   * Draws underline for text
   */
  private drawUnderline(
    lines: readonly { text: string; colour?: string }[],
    x: number,
    y: number,
    maxWidth: number,
    fontFamily: string,
    fontSize: number,
    bold: boolean,
    italic: boolean,
    textColor: string
  ): void {
    const lineHeight = this.textMeasurer.getLineHeight(fontFamily, fontSize, bold, italic);
    const totalHeight = lines.length * lineHeight;
    let currentY = y - totalHeight / 2 + lineHeight / 2;

    this.ctx.strokeStyle = textColor;
    this.ctx.lineWidth = Math.max(1, fontSize / 20);

    for (const { text, colour } of lines) {
      const trimmedLine = text.trim();
      if (trimmedLine) {
        this.ctx.strokeStyle = colour ?? textColor;
        const metrics = this.textMeasurer.measureText(trimmedLine, fontFamily, fontSize, bold, italic);
        const textWidth = metrics.width;

        let underlineX = x;
        // Note: x position already accounts for alignment from calculateTextPosition
        // For left align, text starts at x
        // For center, text is centered at x
        // For right, text ends at x
        underlineX = x - textWidth / 2; // Assuming center aligned calculation

        const underlineY = currentY + lineHeight / 4;
        this.ctx.beginPath();
        this.ctx.moveTo(underlineX, underlineY);
        this.ctx.lineTo(underlineX + textWidth, underlineY);
        this.ctx.stroke();
      }
      currentY += lineHeight;
    }
  }

  /**
   * Optimizes font size to fit text within render rectangle
   */
  private optimizeFontSize(text: string, settings: RenderSettings, renderRect: { width: number; height: number }, baseFontSize: number): number {
    let fontSize = baseFontSize;
    const minFontSize = Math.max(6, Math.floor(baseFontSize * 0.3));

    // Check if text fits with initial font size
    while (fontSize >= minFontSize) {
      const lines = text.split(/\r?\n/);
      const lineHeight = this.textMeasurer.getLineHeight(settings.fontFamily, fontSize, settings.bold, settings.italic);
      const totalHeight = lines.length * lineHeight;

      // Check height
      if (totalHeight > renderRect.height) {
        fontSize--;
        continue;
      }

      // Check width for each line
      let fits = true;
      for (const line of lines) {
        const metrics = this.textMeasurer.measureText(line.trim(), settings.fontFamily, fontSize, settings.bold, settings.italic);
        if (metrics.width > renderRect.width) {
          fits = false;
          break;
        }
      }

      if (fits) {
        break;
      }

      fontSize--;
    }

    return Math.max(minFontSize, fontSize);
  }

  /**
   * Calculates the render rectangle with margins applied
   */
  private calculateRenderRect(settings: RenderArea): {
    x: number;
    y: number;
    width: number;
    height: number;
  } {
    // The canvas has this size only once a picture has been drawn
    const canvasWidth = Math.trunc(settings.renderWidth);
    const canvasHeight = Math.trunc(settings.renderHeight);
    const x = Math.floor((canvasWidth * settings.marginLeft) / 100);
    const y = Math.floor((canvasHeight * settings.marginTop) / 100);
    const width = canvasWidth - Math.floor((canvasWidth * (settings.marginLeft + settings.marginRight)) / 100);
    const height = canvasHeight - Math.floor((canvasHeight * (settings.marginTop + settings.marginBottom)) / 100);

    return { x, y, width, height };
  }

  /**
   * Calculates text position based on alignment
   */
  private calculateTextPosition(
    alignment: "left" | "center" | "right",
    renderRect: { x: number; y: number; width: number; height: number }
  ): { x: number; y: number } {
    let x: number;
    if (alignment === "left") {
      x = renderRect.x;
    } else if (alignment === "right") {
      x = renderRect.x + renderRect.width;
    } else {
      x = renderRect.x + renderRect.width / 2;
    }

    const y = renderRect.y + renderRect.height / 2;

    return { x, y };
  }

  /**
   * Converts alignment to canvas textAlign value
   */
  private getCanvasAlignment(alignment: "left" | "center" | "right"): CanvasTextAlign {
    switch (alignment) {
      case "left":
        return "left";
      case "center":
        return "center";
      case "right":
        return "right";
    }
  }

  /**
   * Builds a CSS font string
   */
  private buildFontString(family: string, size: number, bold: boolean, italic: boolean): string {
    let font = "";
    if (italic) font += "italic ";
    if (bold) font += "bold ";
    // Quoted: a canvas ignores a font whose family is not a valid name ("Source Sans 3" unquoted)
    font += `${size}px ${cssFontFamily(family)}`;
    return font;
  }

  /**
   * Calculates letterbox rectangle for image to fit within bounds while maintaining aspect ratio
   */
  private calculateLetterboxRect(
    imageWidth: number,
    imageHeight: number,
    containerWidth: number,
    containerHeight: number
  ): { x: number; y: number; width: number; height: number } {
    const imageAspect = imageWidth / imageHeight;
    const containerAspect = containerWidth / containerHeight;

    let width: number, height: number, x: number, y: number;

    if (imageAspect > containerAspect) {
      // Image is wider than container
      width = containerWidth;
      height = containerWidth / imageAspect;
      x = 0;
      y = (containerHeight - height) / 2;
    } else {
      // Image is taller than container
      width = containerHeight * imageAspect;
      height = containerHeight;
      x = (containerWidth - width) / 2;
      y = 0;
    }

    return { x, y, width, height };
  }

  /**
   * Calculates source crop rectangle for image to fully cover bounds while maintaining aspect ratio.
   */
  private calculateCoverSourceRect(
    imageWidth: number,
    imageHeight: number,
    containerWidth: number,
    containerHeight: number
  ): { x: number; y: number; width: number; height: number } {
    const imageAspect = imageWidth / imageHeight;
    const containerAspect = containerWidth / containerHeight;

    if (imageAspect > containerAspect) {
      const width = imageHeight * containerAspect;
      const x = (imageWidth - width) / 2;
      return { x, y: 0, width, height: imageHeight };
    }

    const height = imageWidth / containerAspect;
    const y = (imageHeight - height) / 2;
    return { x: 0, y, width: imageWidth, height };
  }

  /**
   * Checks if text fits within a rectangle
   */
  private doesTextFit(
    text: string,
    fontFamily: string,
    fontSize: number,
    bold: boolean,
    italic: boolean,
    renderRect: { width: number; height: number }
  ): boolean {
    const lines = text.split(/\r?\n/);
    const lineHeight = this.textMeasurer.getLineHeight(fontFamily, fontSize, bold, italic);
    const totalHeight = lines.length * lineHeight;

    if (totalHeight > renderRect.height) {
      return false;
    }

    for (const line of lines) {
      const metrics = this.textMeasurer.measureText(line.trim(), fontFamily, fontSize, bold, italic);
      if (metrics.width > renderRect.width) {
        return false;
      }
    }

    return true;
  }

  /**
   * Wraps text to fit within specified width
   */
  private wrapText(
    text: string,
    fontFamily: string,
    fontSize: number,
    bold: boolean,
    italic: boolean,
    maxWidth: number,
    colours: readonly (string | undefined)[]
  ): { text: string; colour?: string }[] {
    const lines = text.split(/\r?\n/);
    const wrappedLines: { text: string; colour?: string }[] = [];

    for (const [index, line] of lines.entries()) {
      const colour = colours[index];
      if (line.trim() === "") {
        wrappedLines.push({ text: "" });
        continue;
      }

      const words = line.split(" ");
      let currentLine = "";

      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const testLine = currentLine === "" ? word : currentLine + " " + word;
        const metrics = this.textMeasurer.measureText(testLine, fontFamily, fontSize, bold, italic);

        if (metrics.width <= maxWidth || currentLine === "") {
          currentLine = testLine;
        } else {
          wrappedLines.push({ text: currentLine, colour });
          currentLine = word;
        }
      }

      if (currentLine !== "") {
        wrappedLines.push({ text: currentLine, colour });
      }
    }

    return wrappedLines;
  }

  /**
   * Calculates total height of text
   */
  private calculateTextHeight(text: string, fontFamily: string, fontSize: number, bold: boolean, italic: boolean): number {
    const lines = text.split(/\r?\n/);
    const lineHeight = this.textMeasurer.getLineHeight(fontFamily, fontSize, bold, italic);
    return lines.length * lineHeight;
  }

  /**
   * Determine if font would cause word breaking (port of C# DetermineNonWordBreakingFont)
   * Returns true if font is OK to use (doesn't break words), false if font is too big
   */
  private determineNonWordBreakingFont(text: string, fontSize: number, settings: RenderSettings, width: number): boolean {
    if (!settings.checkSectionsProjectable) return true;

    const margin = width * 0.7;
    const rxWord = /\w+/g;
    const matches = text.match(rxWord) || [];

    // Sort words by length descending - match C# OrderByDescending
    const words = matches.sort((a, b) => b.length - a.length);

    for (const word of words) {
      const result = this.textMeasurer.measureTextConstrained(word, settings.fontFamily, fontSize, width, settings.bold, settings.italic);

      if (result.linesFilled > 1) {
        // Would break this word - font too big
        return false;
      } else if (result.width < margin) {
        break;
      }
    }

    return true;
  }

  /**
   * Measure text height for given constraints (port of C# MeasureString height logic)
   */
  private measureTextHeight(text: string, fontFamily: string, fontSize: number, bold: boolean, italic: boolean, width: number): number {
    const result = this.textMeasurer.measureTextConstrained(text, fontFamily, fontSize, width, bold, italic);
    return result.height;
  }

  /**
   * Render text with specific font size (port of C# DrawString)
   */
  private renderTextWithFont(
    text: string,
    settings: RenderSettings,
    renderRect: { x: number; y: number; width: number; height: number },
    fontSize: number,
    colourBackdrop?: string
  ): void {
    // Build font string
    const fontString = this.buildFontString(settings.fontFamily, fontSize, settings.bold, settings.italic);

    // Setup text rendering
    this.ctx.font = fontString;
    this.ctx.textAlign = this.getCanvasAlignment(settings.alignment);
    this.ctx.textBaseline = "middle";

    // Calculate text position
    const { x, y } = this.calculateTextPosition(settings.alignment, renderRect);

    // Wrap text if needed
    const colours =
      settings.lineColours?.map((colour) =>
        readableTextColour(colour ?? undefined, colourBackdrop ?? settings.bgColor, false, settings.textColourContrast)
      ) ?? [];
    const wrappedText = this.wrapText(text, settings.fontFamily, fontSize, settings.bold, settings.italic, renderRect.width, colours);
    const paint = (pass: "fill" | "stroke" | "backdrop", fallback: string) =>
      this.drawMultilineText(wrappedText, x, y, renderRect.width, settings.fontFamily, fontSize, settings.bold, settings.italic, pass, fallback);
    if (colourBackdrop && settings.textBandOpacity) {
      this.ctx.save();
      this.ctx.globalAlpha = Math.min(1, settings.textBandOpacity);
      paint("backdrop", colourBackdrop);
      this.ctx.restore();
    }
    this.paintText(settings, paint);

    // Draw underline if enabled
    if (settings.underline) {
      this.drawUnderline(wrappedText, x, y, renderRect.width, settings.fontFamily, fontSize, settings.bold, settings.italic, settings.textColor);
    }
  }

  /** The layers of a text: shadow, outline, then the letters themselves. */
  private paintText(settings: RenderSettings, paint: (pass: "fill" | "stroke", fallback: string) => void): void {
    // Draw shadow first (if enabled)
    if (settings.textShadowEnabled) {
      this.ctx.save();
      const shadowAlpha = Math.max(0, Math.min(1, settings.textShadowOpacity));
      // Convert hex color to RGB and apply opacity
      const rgbColor = this.hexToRgb(settings.textShadowColor);
      this.ctx.shadowColor = `rgba(${rgbColor.r}, ${rgbColor.g}, ${rgbColor.b}, ${shadowAlpha})`;
      this.ctx.shadowBlur = Math.max(0, settings.textShadowBlur);
      this.ctx.shadowOffsetX = settings.textShadowOffset;
      this.ctx.shadowOffsetY = settings.textShadowOffset;
      paint("fill", settings.textColor);
      this.ctx.restore();
    }

    // Draw text outline (stroke)
    if (settings.textBorderWidth > 0) {
      this.ctx.strokeStyle = settings.textBorderColor;
      this.ctx.lineWidth = settings.textBorderWidth;
      this.ctx.lineJoin = "round";
      this.ctx.miterLimit = 2;
      paint("stroke", settings.textColor);
    }

    // Draw text fill
    paint("fill", settings.textColor);
  }

  private messageMeasurer(fontFamily: string): MessageFontMeasurer {
    // A long message is laid out again for each of its parts, with the same words
    const widths = new Map<string, number>();
    return {
      width: (text, font) => {
        const key = `${font.size}|${font.bold}|${font.italic}|${text}`;
        let width = widths.get(key);
        if (width === undefined) {
          ({ width } = this.textMeasurer.measureText(text, fontFamily, font.size, font.bold, font.italic));
          widths.set(key, width);
        }
        return width;
      },
      extent: (font) => this.textMeasurer.getFontExtent(fontFamily, font.size, font.bold, font.italic),
    };
  }

  /** The parts a message is projected in, one picture each; `minimumFontSize` (in pixels of the picture) does not concern a message kept whole. */
  divideMessage(
    document: MessageDocument,
    settings: RenderArea &
      Pick<RenderSettings, "fontFamily" | "fontSize" | "bold" | "italic"> &
      Pick<MessagePartsInput, "division" | "reference" | "natural">,
    minimumFontSize: (fontSize: number) => number
  ): MessageDocument[] {
    const { width, height } = this.calculateRenderRect(settings);
    const size = SectionRenderer.calculateActualFontSize(settings.fontSize, settings.renderWidth, settings.renderHeight);
    const font = { size, bold: settings.bold, italic: settings.italic };
    const { division, renderWidth, renderHeight } = settings;
    const wholeMessage = division === "whole";
    // Never smaller than the drawing goes, or a text said to fit would be cut off
    const drawnMinimum = this.minimumFontSize({ wholeMessage, renderWidth, renderHeight }, size);
    const minimumScale = (wholeMessage ? drawnMinimum : Math.max(drawnMinimum, minimumFontSize(size))) / size;
    return divideMessage(
      document,
      { font, width, height, minimumScale, division, reference: settings.reference, natural: settings.natural },
      this.messageMeasurer(settings.fontFamily)
    );
  }

  /**
   * Draws a text with formatting of its own. The size is reduced like that of a plain text
   * (`drawText`), all its parts in proportion.
   */
  private drawFormattedText(document: MessageDocument, settings: RenderSettings, colourBackdrop?: string): void {
    const { fontFamily, bold, italic } = settings;
    const renderRect = this.calculateRenderRect(settings);
    const measurer = this.messageMeasurer(fontFamily);
    let fontSize = SectionRenderer.calculateActualFontSize(settings.fontSize, settings.renderWidth, settings.renderHeight);
    const minFontSize = this.minimumFontSize(settings, fontSize);
    let layout: MessageLayout;
    for (;;) {
      layout = layoutMessage(document, { size: fontSize, bold, italic }, renderRect.width, measurer);
      const fits = layout.height <= renderRect.height && !(settings.checkSectionsProjectable && layout.brokenWord);
      if (fits || fontSize <= minFontSize) break;
      fontSize = Math.max(minFontSize, fontSize - 1);
    }

    const blockTop = renderRect.y + (renderRect.height - layout.height) / 2;
    this.ctx.textAlign = "left";
    this.ctx.textBaseline = "alphabetic";
    const colours = new Map<string, string | undefined>();
    const colourOf = ({ colour }: MessageFragment) => {
      if (!colour) return undefined;
      if (!colours.has(colour)) {
        colours.set(colour, readableTextColour(colour, colourBackdrop ?? settings.bgColor, false, settings.textColourContrast));
      }
      return colours.get(colour);
    };
    const leftOf = (line: MessageLayout["lines"][number]) => {
      const align = line.align ?? settings.alignment;
      const room = renderRect.width - line.width;
      return renderRect.x + (align === "right" ? room : align === "center" ? room / 2 : 0);
    };
    const eachFragment = (draw: (fragment: MessageFragment, x: number, y: number) => void) => {
      for (const line of layout.lines) {
        const left = leftOf(line);
        for (const fragment of line.fragments) {
          this.ctx.font = this.buildFontString(fontFamily, fragment.font.size, fragment.font.bold, fragment.font.italic);
          draw(fragment, left + fragment.x, blockTop + line.baseline - fragment.rise);
        }
      }
    };

    if (colourBackdrop && settings.textBandOpacity) {
      this.ctx.save();
      this.ctx.globalAlpha = Math.min(1, settings.textBandOpacity);
      this.ctx.fillStyle = colourBackdrop;
      const padding = fontSize * 0.15;
      for (const line of layout.lines) {
        if (line.width > 0) this.fillBand(leftOf(line) - padding, blockTop + line.top, line.width + 2 * padding, line.height);
      }
      this.ctx.restore();
    }
    this.paintText(settings, (pass, fallback) =>
      eachFragment((fragment, x, y) => {
        if (pass === "stroke") this.ctx.strokeText(fragment.text, x, y);
        else {
          this.ctx.fillStyle = colourOf(fragment) ?? fallback;
          this.ctx.fillText(fragment.text, x, y);
        }
      })
    );
    eachFragment((fragment, x, y) => {
      if (!settings.underline && !fragment.underline) return;
      const thickness = Math.max(1, fragment.font.size / 20);
      this.ctx.fillStyle = colourOf(fragment) ?? settings.textColor;
      this.ctx.fillRect(x, y + fragment.font.size * 0.1, fragment.width, thickness);
    });
  }

  /**
   * Convert hex color to RGB components
   */
  private hexToRgb(hex: string): { r: number; g: number; b: number } {
    let cleanHex = hex.replace(/^#/, "");

    // Handle shorthand hex (#RGB -> #RRGGBB)
    if (cleanHex.length === 3) {
      cleanHex = cleanHex[0]! + cleanHex[0]! + cleanHex[1]! + cleanHex[1]! + cleanHex[2]! + cleanHex[2]!;
    }

    const r = parseInt(cleanHex.substring(0, 2), 16) || 0;
    const g = parseInt(cleanHex.substring(2, 4), 16) || 0;
    const b = parseInt(cleanHex.substring(4, 6), 16) || 0;

    return { r, g, b };
  }

  /**
   * Disposes of resources
   */
  dispose(): void {
    // Canvas cleanup if needed
    this.textMeasurer.dispose();
  }
}
