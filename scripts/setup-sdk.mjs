import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const PP_COMMIT = "61fac03acd1fc306164ddc234f7fac4147d04493";
const target = resolve(import.meta.dirname, "../../pp-ref");

if (!existsSync(resolve(target, ".git"))) {
  execSync(`git clone --depth 1 --filter=blob:none --sparse https://github.com/0xbow-io/privacy-pools-v2-monorepo.git "${target}"`, { stdio: "inherit" });
  execSync(`git -C "${target}" sparse-checkout set packages/core-sdk packages/evm-sdk`, { stdio: "inherit" });
  try {
    execSync(`git -C "${target}" fetch --depth 1 origin ${PP_COMMIT} && git -C "${target}" checkout ${PP_COMMIT}`, { stdio: "inherit" });
  } catch {
    console.log("Using HEAD of 0xbow-io/privacy-pools-v2-monorepo");
  }
}

for (const [rel, extra] of [
  ["packages/core-sdk/package.json", {}],
  ["packages/evm-sdk/package.json", { viem: "^2.23.0" }],
]) {
  const p = resolve(target, rel);
  const d = JSON.parse(readFileSync(p, "utf8"));
  for (const sec of ["dependencies", "devDependencies", "optionalDependencies"]) {
    if (!d[sec]) continue;
    for (const [k, v] of Object.entries(d[sec])) {
      const s = String(v);
      if (s.startsWith("catalog:") || (s.startsWith("workspace:") && k !== "@privacy-pools-v2/core-sdk")) {
        delete d[sec][k];
      }
    }
  }
  d.devDependencies = { ...(d.devDependencies || {}), tsup: "^8.5.1", typescript: "^5.6.3", "@types/node": "^22.0.0", ...extra };
  writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
}
console.log("Privacy Pools v2 SDK sparse workspace ready at", target);
