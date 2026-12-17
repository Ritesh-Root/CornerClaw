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
if(plugin.status!=="loaded" || !["search_nearby","listing_upsert"].every(name=>plugin.toolNames.includes(name))) throw Error("Bazaar failed to load");
console.log("Loaded "+plugin.id+" with "+plugin.toolNames.join(", "));
'
