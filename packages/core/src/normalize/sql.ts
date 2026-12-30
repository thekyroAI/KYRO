import type { Cell } from "./cells.js";
import { type TableData, parseFailure, toTable } from "./parsers.js";
import { KyroError } from "../errors.js";

interface Token {
  kind: "word" | "name" | "string" | "number" | "sign";
  text: string;
}

/** Splits SQL text into tokens in one pass. Nothing here or later runs any of it. */
function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  const word = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
  const number = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const close: Record<string, string> = { '"': '"', "`": "`", "[": "]" };
  for (let i = 0; i < sql.length; ) {
    const c = sql[i] as string;
    if (/\s/.test(c)) i++;
    else if (sql.startsWith("--", i)) i = (sql.indexOf("\n", i) + 1) || sql.length;
    else if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      if (end < 0) throw parseFailure("Invalid SQL: a comment is never closed");
      i = end + 2;
    } else if (c === "'" || close[c]) {
      const quote = close[c] ?? "'";
      let text = "";
      for (i++; ; ) {
        const end = sql.indexOf(quote, i);
        if (end < 0) throw parseFailure(`Invalid SQL: a ${c} is never closed`);
        text += sql.slice(i, end);
        i = end + 1;
        // A doubled quote stands for one.
        if (sql[i] !== quote || quote === "]") break;
        text += quote;
        i++;
      }
      // Databases disagree on whether a backslash escapes the next character, so guessing could change a value.
      if (c === "'" && text.includes("\\")) throw parseFailure("Invalid SQL: text with a backslash means different things in different databases. Write it without one");
      tokens.push({ kind: c === "'" ? "string" : "name", text });
    } else {
      word.lastIndex = number.lastIndex = i;
      const found = word.exec(sql)?.[0];
      const digits = found ? undefined : number.exec(sql)?.[0];
      tokens.push(found ? { kind: "word", text: found } : digits ? { kind: "number", text: digits } : { kind: "sign", text: sql.startsWith("::", i) ? "::" : c });
      i += (found ?? digits)?.length ?? (sql.startsWith("::", i) ? 2 : 1);
    }
  }
  return tokens;
}

/** These change nothing about the rows that the INSERT statements hold. */
const HARMLESS = new Set(["SET", "BEGIN", "START", "COMMIT", "USE", "PRAGMA", "LOCK", "UNLOCK", "ANALYZE", "VACUUM", "COMMENT", "GRANT"]);
const NOT_COLUMNS = new Set(["PRIMARY", "FOREIGN", "UNIQUE", "CHECK", "CONSTRAINT", "KEY", "INDEX", "EXCLUDE", "FULLTEXT", "SPATIAL"]);

class Statement {
  #at = 0;
  constructor(readonly tokens: Token[]) {}
  get peek(): Token | undefined {
    return this.tokens[this.#at];
  }
  next(): Token {
    const token = this.tokens[this.#at++];
    if (!token) throw parseFailure("Invalid SQL: a statement ends too early");
    return token;
  }
  /** Goes past the token if it is this keyword or sign. */
  take(text: string): boolean {
    const token = this.peek;
    const is = token !== undefined && (token.kind === "word" || token.kind === "sign") && token.text.toUpperCase() === text;
    if (is) this.#at++;
    return is;
  }
  expect(text: string): void {
    if (!this.take(text)) throw parseFailure(`Invalid SQL: expected ${text} and found ${this.peek ? `"${this.peek.text.slice(0, 40)}"` : "the end of the statement"}`);
  }
  name(): string {
    const token = this.next();
    if (token.kind !== "word" && token.kind !== "name") throw parseFailure(`Invalid SQL: "${token.text.slice(0, 40)}" is not a name`);
    return token.text;
  }
  /** The last part of a name such as schema.table. */
  path(): string {
    let name = this.name();
    while (this.take(".")) name = this.name();
    return name;
  }
}

function literal(statement: Statement): Cell {
  let sign = "";
  if (statement.take("-")) sign = "-";
  else statement.take("+");
  const token = statement.next();
  let value: Cell;
  if (token.kind === "number") value = sign + token.text;
  else if (sign) throw parseFailure("Invalid SQL: a sign must stand before a number");
  else if (token.kind === "string") value = token.text;
  else {
    const keyword = token.kind === "word" ? token.text.toUpperCase() : "";
    if (keyword === "NULL") value = null;
    else if (keyword === "TRUE" || keyword === "FALSE") value = keyword === "TRUE";
    else if (["DATE", "TIMESTAMP", "TIMESTAMPTZ", "TIME", "NUMERIC", "DECIMAL", "N"].includes(keyword) && statement.peek?.kind === "string") value = statement.next().text;
    else throw parseFailure(`Only plain values can be read from SQL, not "${token.text.slice(0, 40)}": nothing is calculated or executed`);
  }
  // A cast such as ::numeric(10,2) says how to store a value, not what it is.
  if (statement.take("::")) {
    statement.path();
    if (statement.take("(")) while (!statement.take(")")) statement.next();
  }
  return value;
}

/** Reads the rows of INSERT statements, and column names from CREATE TABLE. SQL is only text here: it is never executed. */
export function normalizeSql(sql: string, options: { recordPath?: string | undefined; limit: number }): TableData {
  const statements: Token[][] = [[]];
  for (const token of tokenize(sql)) token.kind === "sign" && token.text === ";" ? statements.push([]) : statements.at(-1)?.push(token);
  const columnsOf = new Map<string, string[]>();
  const tables = new Map<string, { name: string; rows: Cell[] }>();

  for (const tokens of statements.filter((s) => s.length)) {
    const s = new Statement(tokens);
    const verb = s.name().toUpperCase();
    if (verb === "CREATE") {
      s.take("TEMPORARY") || s.take("TEMP");
      if (!s.take("TABLE")) continue;
      if (s.take("IF")) (s.expect("NOT"), s.expect("EXISTS"));
      const table = s.path();
      s.expect("(");
      const columns: string[] = [];
      for (let depth = 1, first = true; depth > 0; ) {
        if (first && s.peek && (s.peek.kind === "name" || (s.peek.kind === "word" && !NOT_COLUMNS.has(s.peek.text.toUpperCase())))) columns.push(s.name());
        first = false;
        if (s.take("(")) depth++;
        else if (s.take(")")) depth--;
        else if (s.take(",")) first = depth === 1;
        else s.next();
      }
      columnsOf.set(table.toLowerCase(), columns);
    } else if (verb === "INSERT") {
      s.expect("INTO");
      const name = s.path();
      let columns = columnsOf.get(name.toLowerCase());
      if (s.take("(")) {
        columns = [s.name()];
        while (s.take(",")) columns.push(s.name());
        s.expect(")");
      }
      s.expect("VALUES");
      const table = tables.get(name.toLowerCase()) ?? { name, rows: [] };
      tables.set(name.toLowerCase(), table);
      do {
        s.expect("(");
        const row = [literal(s)];
        while (s.take(",")) row.push(literal(s));
        s.expect(")");
        const names = columns ?? row.map((_, i) => `column_${i + 1}`);
        if (names.length !== row.length) throw parseFailure(`Invalid SQL: a row of ${name} has ${row.length} values for ${names.length} columns`);
        if (new Set(names).size !== names.length) throw parseFailure(`Invalid SQL: ${name} names a column twice`);
        table.rows.push(Object.fromEntries(names.map((column, i) => [column, row[i] ?? null])));
      } while (s.take(","));
      if (s.peek) throw parseFailure(`Invalid SQL: "${s.peek.text.slice(0, 40)}" after the values of ${name} is not supported`);
    } else if (!HARMLESS.has(verb)) throw parseFailure(`${verb.slice(0, 40)} is not supported: rows are read from INSERT statements, and nothing is executed`);
  }

  const wanted = options.recordPath?.split(".").at(-1)?.toLowerCase();
  const found = wanted === undefined ? [...tables.values()].reduce<{ name: string; rows: Cell[] } | undefined>((a, b) => (a && a.rows.length >= b.rows.length ? a : b), undefined) : tables.get(wanted);
  if (!found) {
    if (wanted !== undefined) throw new KyroError("INVALID_REQUEST", `The SQL text has no rows for the table "${options.recordPath}"`);
    throw parseFailure("The SQL text has no INSERT statement with values");
  }
  const result = toTable(found.rows, found.name, options.limit);
  const others = [...tables.values()].filter((table) => table !== found).map((table) => table.name);
  if (wanted === undefined && others.length) result.warnings.push({ code: "other_tables", field: null, message: `Only ${found.name} was read. Other tables with rows: ${others.slice(0, 10).join(", ")}. Choose one with recordPath` });
  return result;
}
