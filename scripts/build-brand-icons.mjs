import fs from 'node:fs/promises';
import sharp from 'sharp';

// Existing approved 512px logo, including the eye and wordmark. Never modify it.
// For tiny browser/search icons isolate the existing eye (no redraw).
const source = await fs.readFile('dist/favicon.png');
const meta = await sharp(source).metadata();
if (meta.width !== 512 || meta.height !== 512 || meta.format !== 'png') throw Error('Unexpected AJSEE logo source');
const eye = await sharp(source).extract({left:147,top:63,width:228,height:228})
  .flatten({background:'#ffffff'}).png().toBuffer();
const small = async size => sharp(eye).resize(size,size,{fit:'fill'}).png().toBuffer();
await fs.writeFile('dist/favicon-96x96.png',await small(96));
await fs.writeFile('dist/favicon-192x192.png',await sharp(source).resize(192,192).png().toBuffer());
// ICO directory with three PNG payloads, conventional browser fallback.
const sizes=[16,32,48];
const frames=await Promise.all(sizes.map(small));
const directory=Buffer.alloc(6+16*sizes.length);
directory.writeUInt16LE(1,2);directory.writeUInt16LE(sizes.length,4);
let offset=directory.length;
frames.forEach((frame,i)=>{
  const at=6+i*16,size=sizes[i];
  directory[at]=size;directory[at+1]=size;
  directory.writeUInt16LE(1,at+4);directory.writeUInt16LE(32,at+6);
  directory.writeUInt32LE(frame.length,at+8);directory.writeUInt32LE(offset,at+12);
  offset+=frame.length;
});
await fs.writeFile('dist/favicon.ico',Buffer.concat([directory,...frames]));
console.log('[brand icons] generated 96px search icon, ICO 16/32/48 and 192px manifest icon from existing logo');

// C6: a landscape share card from the existing approved, unmodified logo.
// Preserve proportions and keep the full logo in the central square safe area.
const logo = await sharp('dist/images/logo-ajsee.png')
  .resize({width:420}).png().toBuffer();
const card = await sharp({create:{width:1200,height:630,channels:3,background:'#fafbf8'}})
  .composite([{input:logo,gravity:'centre'}])
  .jpeg({quality:88,mozjpeg:true}).toBuffer();
if(card.length>180000)throw Error('AJSEE share card exceeds 180 kB');
await fs.writeFile('dist/images/ajsee-social-card.jpg',card);
console.log('[brand social] 1200x630 JPEG, '+card.length+' bytes; approved logo preserved');
