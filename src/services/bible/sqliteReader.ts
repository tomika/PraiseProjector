/**
 * Reads whole tables of an SQLite database file (https://www.sqlite.org/fileformat2.html).
 * Bible modules need no more than that, so the app carries no SQL engine. Read only; no indexes,
 * no WITHOUT ROWID tables, and nothing that is only in a separate WAL file.
 */

export type SqliteValue = string | number | null | Uint8Array;
export type SqliteRow = Record<string, SqliteValue>;

interface TableSchema {
  name: string;
  rootPage: number;
  columns: string[];
  /** The INTEGER PRIMARY KEY column: its value is the row id, not stored in the row. */
  rowIdColumn: number;
}

const MAGIC = "SQLite format 3\0";

export function isSqliteFile(bytes: Uint8Array): boolean {
  return bytes.length >= 100 && Array.from(MAGIC).every((character, index) => bytes[index] === character.charCodeAt(0));
}

/** Column names of a CREATE TABLE statement, lower case. */
function parseColumns(sql: string): { columns: string[]; rowIdColumn: number } {
  const body = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, " ").slice(sql.indexOf("(") + 1);
  const definitions: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const character of body) {
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'" || character === "`") quote = character;
    else if (character === "[") quote = "]";
    else if (character === "(") depth++;
    else if (character === ")" && depth-- === 0) break;
    else if (character === "," && depth === 0) {
      definitions.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  definitions.push(current);
  const columns: string[] = [];
  const integerColumns = new Set<string>();
  let rowIdColumn = -1;
  for (const definition of definitions) {
    const match = /^\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`|\[([^\]]+)\]|([^\s(]+))([\s\S]*)$/.exec(definition);
    if (!match) continue;
    if (match[5] && /^(primary|unique|check|foreign|constraint)$/i.test(match[5])) {
      const key = /^\s*(?:constraint\s+\S+\s+)?primary\s+key\s*\(\s*["'`[]?(\w+)["'`\]]?\s*\)/i.exec(definition);
      const index = key ? columns.indexOf(key[1].toLowerCase()) : -1;
      if (index >= 0 && integerColumns.has(columns[index])) rowIdColumn = index;
      continue;
    }
    const name = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]).toLowerCase();
    columns.push(name);
    if (/^\s*integer\b/i.test(match[6])) integerColumns.add(name);
    if (/^\s*integer\s[^,]*\bprimary\s+key\b(?!\s+desc)/i.test(match[6])) rowIdColumn = columns.length - 1;
  }
  return { columns, rowIdColumn };
}

export class SqliteReader {
  private readonly view: DataView;
  private readonly pageSize: number;
  private readonly usable: number;
  private readonly decoder: TextDecoder;
  private readonly schema: TableSchema[] = [];

  constructor(private readonly bytes: Uint8Array) {
    if (!isSqliteFile(bytes)) throw new Error("Not an SQLite database");
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = this.view.getUint16(16);
    this.pageSize = size === 1 ? 65536 : size;
    if (this.pageSize < 512 || (this.pageSize & (this.pageSize - 1)) !== 0) throw new Error("Damaged SQLite header");
    this.usable = this.pageSize - bytes[20];
    this.decoder = new TextDecoder(["utf-8", "utf-8", "utf-16le", "utf-16be"][this.view.getUint32(56)] ?? "utf-8");
    this.readRows(1, (_, [type, name, , rootPage, sql]) => {
      if (type !== "table" || typeof name !== "string" || typeof rootPage !== "number" || typeof sql !== "string") return;
      if (/\)[^)]*\bwithout\s+rowid\b[^)]*$/i.test(sql) || rootPage < 1) return;
      this.schema.push({ name: name.toLowerCase(), rootPage, ...parseColumns(sql) });
    });
  }

  hasTable(name: string): boolean {
    return this.schema.some((table) => table.name === name.toLowerCase());
  }

  /** Every row of a table, with lower-case column names; none when there is no such table. */
  readTable(name: string): SqliteRow[] {
    const table = this.schema.find((entry) => entry.name === name.toLowerCase());
    if (!table) return [];
    const rows: SqliteRow[] = [];
    this.readRows(table.rootPage, (rowId, values) => {
      const row: SqliteRow = {};
      table.columns.forEach((column, index) => {
        row[column] = index === table.rowIdColumn && (values[index] ?? null) === null ? rowId : (values[index] ?? null);
      });
      rows.push(row);
    });
    return rows;
  }

  private readRows(rootPage: number, onRow: (rowId: number, values: SqliteValue[]) => void): void {
    const visited = new Set<number>();
    const walk = (page: number) => {
      const start = (page - 1) * this.pageSize;
      if (page < 1 || visited.has(page) || start + this.pageSize > this.bytes.length) throw new Error("Damaged SQLite database");
      visited.add(page);
      const header = page === 1 ? start + 100 : start;
      const type = this.bytes[header];
      const cells = this.view.getUint16(header + 3);
      if (type === 0x05) {
        for (let i = 0; i < cells; i++) walk(this.view.getUint32(start + this.view.getUint16(header + 12 + i * 2)));
        walk(this.view.getUint32(header + 8));
      } else if (type === 0x0d) {
        for (let i = 0; i < cells; i++) {
          const [size, afterSize] = this.varint(start + this.view.getUint16(header + 8 + i * 2));
          const [rowId, afterRowId] = this.varint(afterSize);
          onRow(rowId, this.record(this.payload(afterRowId, size)));
        }
      } else throw new Error("Damaged SQLite database");
    };
    walk(rootPage);
  }

  private varint(at: number, bytes = this.bytes): [value: number, next: number] {
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const byte = bytes[at + i];
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return [value, at + i + 1];
    }
    // All 64 bits are in use: a negative number, or one too large to matter here
    let whole = 0n;
    for (let i = 0; i < 8; i++) whole = (whole << 7n) | BigInt(bytes[at + i] & 0x7f);
    return [Number(BigInt.asIntN(64, (whole << 8n) | BigInt(bytes[at + 8]))), at + 9];
  }

  /** The bytes of a row; what does not fit its page continues on a chain of overflow pages. */
  private payload(at: number, size: number): Uint8Array {
    const most = this.usable - 35;
    if (size <= most) return this.bytes.subarray(at, at + size);
    if (size > this.bytes.length) throw new Error("Damaged SQLite database");
    const least = Math.floor(((this.usable - 12) * 32) / 255) - 23;
    const wanted = least + ((size - least) % (this.usable - 4));
    const local = wanted <= most ? wanted : least;
    const result = new Uint8Array(size);
    result.set(this.bytes.subarray(at, at + local));
    let page = this.view.getUint32(at + local);
    for (let filled = local; filled < size; ) {
      const start = (page - 1) * this.pageSize;
      if (page < 1 || start + this.pageSize > this.bytes.length) throw new Error("Damaged SQLite database");
      const length = Math.min(size - filled, this.usable - 4);
      result.set(this.bytes.subarray(start + 4, start + 4 + length), filled);
      filled += length;
      page = this.view.getUint32(start);
    }
    return result;
  }

  private record(bytes: Uint8Array): SqliteValue[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const [headerSize, first] = this.varint(0, bytes);
    const values: SqliteValue[] = [];
    let body = headerSize;
    for (let at = first; at < headerSize; ) {
      const [type, next] = this.varint(at, bytes);
      at = next;
      if (type >= 12) {
        const length = Math.floor((type - 12) / 2);
        const part = bytes.subarray(body, body + length);
        values.push(type % 2 === 1 ? this.decoder.decode(part) : part);
        body += length;
      } else if (type === 7) {
        values.push(view.getFloat64(body));
        body += 8;
      } else if (type >= 1 && type <= 6) {
        const length = [0, 1, 2, 3, 4, 6, 8][type];
        let value = view.getInt8(body);
        for (let i = 1; i < length; i++) value = value * 256 + bytes[body + i];
        values.push(value);
        body += length;
      } else values.push(type === 8 ? 0 : type === 9 ? 1 : null);
    }
    return values;
  }
}
