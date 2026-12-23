import React from "react";
import type { MessageParagraph } from "../../../../common/message-document";

/** A message in a list: verse numbers and emphasis are kept, sizes and colours are left to the list. */
export const MessageText: React.FC<{ paragraphs: readonly MessageParagraph[] }> = ({ paragraphs }) => (
  <>
    {paragraphs.map(({ runs }, line) => (
      <React.Fragment key={line}>
        {line > 0 && "\n"}
        {runs.map((run, index) => {
          let content: React.ReactNode = run.text;
          if (run.bold) content = <strong>{content}</strong>;
          if (run.italic) content = <em>{content}</em>;
          if (run.underline) content = <u>{content}</u>;
          return run.superscript ? <sup key={index}>{content}</sup> : <React.Fragment key={index}>{content}</React.Fragment>;
        })}
      </React.Fragment>
    ))}
  </>
);
