import {writeFile,copyFile,mkdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {build} from 'esbuild';

// Several renderers embed Function.toString(). Preserve their exact source.
export async function pack(){
  const root='generated/e32';
  const entry='prototypes/opt-01c/daily-capacity.integration.mjs';
  const options={platform:'node',format:'esm',target:'node24',bundle:true};
  const {metafile}=await build({...options,entryPoints:[entry],packages:'external',metafile:true,write:false});
  for(const file of Object.keys(metafile.inputs)){
    if(!/^(scripts|prototypes|content|src|shared|netlify)\/[a-zA-Z0-9._/-]+\.(m?js|json)$/.test(file)||file.includes('..')) throw Error('Unexpected E32 input');
    const dest=join(root,file);
    await mkdir(dirname(dest),{recursive:true});
    await copyFile(file,dest);
  }
  await writeFile(join(root,'package.json'),'{"type":"module"}');
  await build({...options,stdin:{contents:`export {JSDOM} from 'jsdom';
    export * from '@netlify/blobs'; export * from '@netlify/identity';`,resolveDir:process.cwd()},
    outfile:join(root,'deps.mjs'),external:['canvas'],
    banner:{js:"import {createRequire as makeRequire} from 'node:module'; const require=makeRequire(import.meta.url);"}});
  await writeFile(join(root,'xhr-sync-worker.js'),"throw Error('Network disabled')");
  await writeFile(join(root,'start.mjs'),`
    import {registerHooks} from 'node:module';
    registerHooks({resolve(name,context,next){
      if(['jsdom','@netlify/blobs','@netlify/identity'].includes(name))
        return {url:new URL('./deps.mjs',import.meta.url).href,shortCircuit:true};
      return next(name,context);
    }});
    globalThis.fetch=()=>{throw Error('Network disabled')};
    await import('./${entry}');
  `);
}
