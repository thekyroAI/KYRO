// A Postgres server on this machine with a certificate of its own, for tests of programs that accept no other.
import { execFileSync } from "node:child_process";
import { chmodSync, chownSync, copyFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Server } from "./witness/cluster.js";

export interface Authority { certificate: string; key: string }
/** An authority that nobody but the test trusts. Lasts a day. */
export function authority(folder: string, name = "ca"): Authority {
  const [certificate, key] = [join(folder, `${name}.pem`), join(folder, `${name}.key`)];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=Kyro test ${name}`, "-keyout", key, "-out", certificate], { stdio: "ignore" });
  return { certificate, key };
}
/** A certificate for these names, such as `DNS:localhost`. */
export function certificateFor(folder: string, file: string, names: string, by: Authority, validity = ["-days", "1"]): Authority {
  const [certificate, key, request] = [join(folder, `${file}.pem`), join(folder, `${file}.key`), join(folder, `${file}.csr`)];
  execFileSync("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=Kyro test server", "-addext", `subjectAltName=${names}`, "-keyout", key, "-out", request], { stdio: "ignore" });
  execFileSync("openssl", ["x509", "-req", "-in", request, "-CA", by.certificate, "-CAkey", by.key, "-CAcreateserial", "-copy_extensions", "copy", "-out", certificate, ...validity], { stdio: "ignore" });
  return { certificate, key };
}
/** Makes the server show this certificate from its next start on. It takes a key only from its own user. */
export async function encrypt(server: Server, { certificate, key }: Authority): Promise<void> {
  const { uid, gid } = statSync(server.base);
  for (const [from, name] of [[certificate, "server.pem"], [key, "server.key"]] as const) {
    copyFileSync(from, join(server.base, name));
    chmodSync(join(server.base, name), 0o600);
    chownSync(join(server.base, name), uid, gid);
  }
  await server.stop();
  if (!server.settings.includes("ssl=on")) server.settings.push("ssl=on", `ssl_cert_file=${server.base}/server.pem`, `ssl_key_file=${server.base}/server.key`);
  await server.start();
}
