const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.join(__dirname,"..");
test("manifest exposes test and validation scripts",()=>{const pkg=JSON.parse(fs.readFileSync(path.join(root,"package.json"),"utf8"));assert.equal(pkg.scripts.test,"node --test");assert.equal(pkg.scripts.validate,"node scripts/validate-source.js");});
test("core modules are present",()=>{for(const file of ["handler.js","eventHandler.js","core/pluginManager.js","lib/settings.js"])assert.ok(fs.statSync(path.join(root,file)).size>0);});
test("settings feature defaults are booleans",()=>{const settings=require("../lib/settings");for(const key of ["autotyping","autorecording","autoread","anticall"])assert.equal(typeof settings.DEFAULTS.global[key],"boolean");});
