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
  /** Every part of a name such as schema.table. */
  path(): string[] {
    const parts = [this.name()];
    while (this.take(".")) parts.push(this.name());
    if (parts.length > 4) throw parseFailure(`Invalid SQL: a name has ${parts.length} parts, and server.database.schema.table is the most`);
    return parts;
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

/** Letters count the same in both cases. A quoted name may have a dot in it, so the parts are never simply joined. */
const keyOf = (parts: string[]) => JSON.stringify(parts.map((part) => part.toLowerCase()));
const shown = (parts: string[]) => parts.map((part) => (/[."]/.test(part) ? `"${part.replaceAll('"', '""')}"` : part)).join(".");
/** The keys of b.c and c for a.b.c. */
const endsOf = (parts: string[]) => parts.slice(1).map((_, i) => keyOf(parts.slice(i + 1)));
const endsWith = (parts: string[], end: string[]) => parts.length >= end.length && keyOf(parts.slice(-end.length)) === keyOf(end);
/** `public` is where Postgres puts a table that is named without a schema, so both ways to write it mean the same table. */
const withoutPublic = (parts: string[]) => (parts.length === 2 && parts[0]?.toLowerCase() === "public" ? parts.slice(1) : parts);

/**
 * Follows which database and schema the text is in, so that tables of the same name in two of them, such as live.balances
 * and test.balances, are never taken for one.
 */
class Place {
  #database: string[] = [];
  #schema: string[] = [];
  /** The schema to go back to after a transaction that changed it with SET LOCAL. */
  #before: string[] | null = null;
  /** The database that was in use where a name without one stands. */
  readonly #usedIn = new Map<string, string>();

  use(s: Statement): void {
    if (["ROLE", "WAREHOUSE", "SECONDARY"].some((word) => s.take(word))) return;
    const isSchema = s.take("SCHEMA");
    if (!isSchema) s.take("DATABASE") || s.take("CATALOG");
    const parts = s.path();
    if (s.peek) throw parseFailure(`Invalid SQL: "${s.peek.text.slice(0, 40)}" after USE ${shown(parts).slice(0, 100)}. End every statement with a semicolon`);
    if (!isSchema || parts.length > 1) this.#database = isSchema ? parts.slice(0, -1) : parts;
    this.#schema = isSchema ? parts.slice(-1) : [];
    this.#check();
  }

  set(s: Statement): void {
    const isLocal = s.take("LOCAL");
    if (!isLocal) s.take("SESSION");
    if (!s.take("SEARCH_PATH") && !s.take("SCHEMA")) return;
    s.take("TO") || s.take("=");
    const listed: string[] = [];
    do {
      const { kind, text } = s.next();
      if (!(kind === "word" && text.toUpperCase() === "DEFAULT") && !["", "$user", "pg_catalog"].includes(text)) listed.push(text);
    } while (s.take(","));
    if (isLocal) this.#before ??= this.#schema;
    this.#schema = listed.slice(0, 1);
    this.#check();
  }

  /** The name goes in front of every table after it, so a very long one would cost work each time. No database allows it. */
  #check(): void {
    if ([...this.#database, ...this.#schema].some((part) => part.length > 255)) throw parseFailure("Invalid SQL: the name of a database or schema has more than 255 characters");
  }

  commit(): void {
    if (this.#before) this.#schema = this.#before;
    this.#before = null;
  }

  /** The full name of a table, as far as the text gives it. */
  of(written: string[]): { parts: string[]; database: string | null } {
    const parts = written.length === 1 ? [...this.#database, ...this.#schema, ...written] : written;
    const database = shown(this.#database);
    if (!database) return { parts: withoutPublic(parts), database: null };
    // In some databases the first of two parts is the database, and in others it is a schema inside the one in use.
    const isOpen = parts.length === 2 && parts[0]?.toLowerCase() !== database.toLowerCase();
    const [key, inUse] = [keyOf(parts), isOpen ? database : ""];
    const earlier = this.#usedIn.get(key);
    if (earlier !== undefined && earlier.toLowerCase() !== inUse.toLowerCase())
      throw parseFailure(`${shown(parts).slice(0, 100)} is used in more than one database, so its rows could belong to different tables. Write database.schema.table`);
    this.#usedIn.set(key, inUse);
    return { parts, database: isOpen ? database : null };
  }
}

/** recordPath as the parts of a name. Quotes keep a dot inside a part. */
const partsOf = (path: string) => (path.match(/"(?:[^"]|"")*"|[^.]+/g) ?? []).map((part) => (/^".*"$/s.test(part) ? part.slice(1, -1).replaceAll('""', '"') : part));

interface Table { parts: string[]; database: string | null; rows: Cell[] }

/** Reads the rows of INSERT statements, and column names from CREATE TABLE. SQL is only text here: it is never executed. */
export function normalizeSql(sql: string, options: { recordPath?: string | undefined; limit: number }): TableData {
  const statements: Token[][] = [[]];
  for (const token of tokenize(sql)) token.kind === "sign" && token.text === ";" ? statements.push([]) : statements.at(-1)?.push(token);
  const place = new Place();
  const created = new Map<string, string[]>();
  /** The same tables under each shorter form of their names, because a text can have thousands. */
  const createdBy = new Map<string, Set<string>>();
  const tables = new Map<string, Table>();
  /** From CREATE TABLE of the same table. If only one of the two names has a schema, there must be no other table it could be. */
  const columnsOf = (parts: string[]): string[] | undefined => {
    const same = created.get(keyOf(parts));
    if (same) return same;
    const longer = createdBy.get(keyOf(parts));
    if (longer && longer.size > 1) return undefined;
    const similar = new Set([...(longer ?? []), ...endsOf(parts).filter((end) => created.has(end))]);
    return similar.size === 1 ? created.get([...similar][0] as string) : undefined;
  };

  for (const tokens of statements.filter((s) => s.length)) {
    const s = new Statement(tokens);
    const verb = s.name().toUpperCase();
    if (verb === "CREATE") {
      s.take("TEMPORARY") || s.take("TEMP");
      if (!s.take("TABLE")) continue;
      if (s.take("IF")) (s.expect("NOT"), s.expect("EXISTS"));
      const { parts } = place.of(s.path());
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
      created.set(keyOf(parts), columns);
      for (const end of endsOf(parts)) createdBy.set(end, (createdBy.get(end) ?? new Set()).add(keyOf(parts)));
    } else if (verb === "INSERT") {
      s.expect("INTO");
      const { parts, database } = place.of(s.path());
      const [key, name] = [keyOf(parts), shown(parts)];
      let columns: string[] | undefined;
      if (s.take("(")) {
        columns = [s.name()];
        while (s.take(",")) columns.push(s.name());
        s.expect(")");
      } else columns = columnsOf(parts);
      s.expect("VALUES");
      const table = tables.get(key) ?? { parts, database, rows: [] };
      tables.set(key, table);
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
    } else if (verb === "USE") place.use(s);
    else if (verb === "SET") place.set(s);
    else if (verb === "COMMIT") place.commit();
    else if (!HARMLESS.has(verb)) throw parseFailure(`${verb.slice(0, 40)} is not supported: rows are read from INSERT statements, and nothing is executed`);
  }

  const all = [...tables.values()];
  if (!all.length) throw parseFailure("The SQL text has no INSERT statement with values");
  const namesakes = (table: Table) => all.filter((other) => other !== table && endsWith(other.parts, table.parts.slice(-1)));
  const nameOf = (table: Table) => shown(table.parts);
  const list = (some: Table[]) => some.slice(0, 10).map(nameOf).join(", ");
  const found = options.recordPath === undefined ? all.reduce((a, b) => (a.rows.length >= b.rows.length ? a : b)) : choose(tables, options.recordPath, list);
  const result = toTable(found.rows, nameOf(found), options.limit);
  const others = options.recordPath === undefined ? all.filter((table) => table !== found) : [];
  if (others.length) result.warnings.push({ code: "other_tables", field: null, message: `Only ${nameOf(found)} was read. Other tables with rows: ${list(others)}. Choose one with recordPath` });
  else if (found.parts.length === 1 && namesakes(found).length)
    result.warnings.push({ code: "same_name", field: null, message: `This is ${nameOf(found)}, named without a schema or in public. These are other tables: ${list(namesakes(found))}` });
  if (found.database !== null)
    result.warnings.push({ code: "database_not_in_name", field: null, message: `The rows of ${nameOf(found)} come after USE ${found.database}. Unless ${shown(found.parts.slice(0, 1))} is itself a database, they belong to ${found.database}` });
  return result;
}

/** The table that the caller asked for, and never one of the same name from somewhere else. */
function choose(tables: Map<string, Table>, recordPath: string, list: (some: Table[]) => string): Table {
  const wanted = withoutPublic(partsOf(recordPath));
  const exact = tables.get(keyOf(wanted));
  if (exact) return exact;
  const [first, ...more] = [...tables.values()].filter((table) => endsWith(table.parts, wanted));
  if (more.length && first) throw new KyroError("INVALID_REQUEST", `recordPath "${recordPath}" fits more than one table: ${list([first, ...more])}. Give the full name of one`);
  if (!first) throw new KyroError("INVALID_REQUEST", `The SQL text has no rows for the table "${recordPath}". It has rows for: ${list([...tables.values()])}`);
  return first;
}
