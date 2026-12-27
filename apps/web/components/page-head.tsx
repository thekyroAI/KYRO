import type { ReactNode } from "react";
import { Instrument } from "./instrument";

/** The top of every page but the first: the same panel, light and dial, only smaller. */
export function PageHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="wrap stage">
      <div className="view intro"><Instrument /><div className="words"><h1>{title}</h1><p>{children}</p></div></div>
    </div>
  );
}
