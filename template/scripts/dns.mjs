// Finds out whether a name is free, before Wrangler gets a chance to replace its records.
import { randomUUID } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { Problem } from "./lib.mjs";

const resolver = new Resolver({ timeout: 5000, tries: 2 });
const ask = (name, type) => resolver.resolve(name, type);

async function recordsOf(name, types, resolve) {
  const found = [];
  for (const type of types) {
    try {
      found.push(...(await resolve(name, type)).map((value) => `${type} ${value}`));
    } catch (error) {
      if (!["ENOTFOUND", "ENODATA"].includes(error.code)) throw new Problem(`Couldn't look up ${name} (${error.code}), so it isn't clear whether it's free. Nothing was changed.`);
    }
  }
  return found;
}

// Returns { records, wildcard, nameservers }. The name is free when records is empty.
export async function lookUp(name, resolve = ask) {
  // "No such name" only means something if this computer can see the domain itself.
  // Some sandboxes and VPNs give that answer for every name they don't allow.
  let nameservers = [];
  for (let labels = name.split(".").slice(1); labels.length > 1 && !nameservers.length; labels = labels.slice(1)) {
    nameservers = (await recordsOf(labels.join("."), ["NS"], resolve)).map((record) => record.slice(3));
  }
  if (!nameservers.length) throw new Problem(`Can't find the domain above ${name} from this computer, so it isn't clear whether the name is free. Check the spelling and the network. Nothing was changed.`);

  const types = ["CNAME", "A", "AAAA", "NS"];
  const records = await recordsOf(name, types, resolve);
  const madeUp = `${randomUUID().slice(0, 13)}.${name.split(".").slice(1).join(".")}`;
  const wildcard = records.length > 0 && (await recordsOf(madeUp, types, resolve)).length > 0;
  return { records, wildcard, nameservers };
}
