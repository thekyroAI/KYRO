import Link from "next/link";
import { PageHead } from "@/components/page-head";

export default function NotFound() {
  return <div className="lone"><PageHead title="Page not found">There is nothing at this address. <Link className="link" href="/">Go to the dashboard</Link>.</PageHead></div>;
}
