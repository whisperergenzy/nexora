const fs=require("fs");
const path=require("path");
const {execFileSync}=require("child_process");
const root=path.join(__dirname,"..");
let failed=false;
function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())walk(full);else if(entry.isFile()&&entry.name.endsWith(".js")){try{execFileSync(process.execPath,["--check",full],{stdio:"inherit"});}catch{failed=true;console.error("[VALIDATE] Syntax error:",path.relative(root,full));}}}}
for(const dir of ["commands","events","plugins","lib","core","scripts","tools"]){const full=path.join(root,dir);if(fs.existsSync(full))walk(full);}
for(const file of ["index.js","handler.js","eventHandler.js"]){try{execFileSync(process.execPath,["--check",path.join(root,file)],{stdio:"inherit"});}catch{failed=true;console.error("[VALIDATE] Syntax error:",file);}}
if(failed)process.exitCode=1;else console.log("[VALIDATE] All JavaScript syntax checks passed.");
