/** Generate browser/PWA icons from the same GymOS artwork as the site header. */
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const root = path.join(__dirname, '..');
const source = path.join(root, 'public/brand/gymos-mark.png');
async function png(size) {
  const inset = Math.round(size * 0.1);
  return sharp(source).resize(size - inset * 2, size - inset * 2, {fit:'contain'})
    .flatten({background:'#ffffff'}).extend({top:inset,bottom:inset,left:inset,right:inset,background:'#ffffff'})
    .resize(size,size).png().toBuffer();
}
(async () => {
  for (const size of [192,512]) {
    const bytes = await png(size);
    fs.writeFileSync(path.join(root, `public/icon-${size}x${size}.png`), bytes);
    fs.writeFileSync(path.join(root, `public/brand/gymos-icon-${size}-v2.png`), bytes);
    if(size===512) fs.writeFileSync(path.join(root, 'src/app/icon.png'), bytes);
  }
  const sizes=[16,32,48];const images=await Promise.all(sizes.map(png));
  const header=Buffer.alloc(6+sizes.length*16);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  sizes.forEach((size,i)=>{const p=6+i*16;header[p]=size;header[p+1]=size;header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);header.writeUInt32LE(images[i].length,p+8);header.writeUInt32LE(offset,p+12);offset+=images[i].length;});
  const ico=Buffer.concat([header,...images]);
  for(const file of ['public/favicon.ico','src/app/favicon.ico','public/brand/gymos-favicon-v2.ico'])fs.writeFileSync(path.join(root,file),ico);
  console.log('Generated GymOS branded browser and PWA icons.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
