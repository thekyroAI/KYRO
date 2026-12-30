"use client";
import { type ReactNode, useState } from "react";

export type Lang = "json" | "ts" | "sh";
/** One group for each colour: comment, string (with the colon after a JSON key), word, number. */
const TOKENS: Record<Lang, RegExp> = {
  json: /(\/\/.*)|("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?)/g,
  ts: /(\/\/.*)|("(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)()|\b(import|from|const|let|new|await|async|if|else|for|while|throw|return|break|null|true|false|process|undefined)\b|(\b\d[\d_]*n?\b)/g,
  sh: /((?:^|(?<=\s))#.*)|("(?:\\.|[^"\\])*"|'[^']*')()|(?:^|(?<=[\s(|]))(curl|claude|export|node|pnpm|npx|jq)\b|((?<=\s)--?[A-Za-z][\w-]*)/gm,
};

function highlight(text: string, lang: Lang): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKENS[lang])) {
    const [whole, comment, quoted, colon, word] = match;
    parts.push(text.slice(last, match.index));
    parts.push(<span key={match.index} className={comment ? "c" : quoted ? (colon ? "k" : "s") : word ? "w" : "n"}>{whole}</span>);
    last = match.index + whole.length;
  }
  return [...parts, text.slice(last)];
}

/** Dark for what is to be run or built, light for what an API answered. The button has a line of its own, so it covers nothing. */
export function Code({ text, lang, light = false, label = "code" }: { text: string; lang: Lang; light?: boolean; label?: string }) {
  const [state, setState] = useState("Copy");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("Copied");
    } catch {
      setState("Copy failed");
    }
    setTimeout(() => setState("Copy"), 1600);
  };
  return (
    <div className={light ? "code light" : "code"}>
      <div className="bar"><span>{label}</span><button type="button" className="copy" onClick={copy} aria-label={`Copy ${label}`} aria-live="polite">{state}</button></div>
      {/* Focusable, so keyboard users can scroll it. */}
      <pre tabIndex={0}>{text.length < 200_000 ? highlight(text, lang) : text}</pre>
    </div>
  );
}
