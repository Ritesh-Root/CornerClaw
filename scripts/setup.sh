#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
npm run build
npm run configure
npm run seed
npm run openclaw -- config validate
npm run --silent inspect | node --input-type=module -e '
import {readFileSync} from "node:fs";
const {plugin} = JSON.parse(readFileSync(0,"utf8"));
const manifest = JSON.parse(readFileSync("plugins/cornerclaw/openclaw.plugin.json","utf8"));
if(plugin.status!=="loaded" || plugin.toolNames.length!==manifest.contracts.tools.length || !manifest.contracts.tools.every(name=>plugin.toolNames.includes(name))) throw Error("CornerClaw failed to load all tools");
if(plugin.hookCount!==4) throw Error("CornerClaw failed to load all four policy hooks");
console.log("Loaded "+plugin.id+" with "+plugin.hookCount+" policy hooks and "+plugin.toolNames.join(", "));
'
