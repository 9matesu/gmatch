import { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
const base = process.env.APPDATA + "\\gmatch-dev";
const cfg = base + "\\server-mode.json";
console.log("server-mode", existsSync(cfg) ? readFileSync(cfg,"utf8") : "none");
console.log("localStorage keys with register hint: see renderer storage");
const p = base + "\\orbit.sqlite";
if (existsSync(p)) {
  const db = new Database(p,{readonly:true});
  console.log("meta", db.query("select key,substr(value,1,120) value from SystemMeta where key like '%hint%' or key='lobby_name'").all());
}
