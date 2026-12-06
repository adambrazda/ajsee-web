import { readFile, writeFile } from 'node:fs/promises';
import { makeRefreshStatus } from '../shared/daily-refresh.js';
const read = async name => JSON.parse(await readFile('public/data/'+name+'.json','utf8'));
const [sms,colosseum,home] = await Promise.all(['smsticket-events','colosseumticket-events','home-featured-events'].map(read));
const status = makeRefreshStatus({sms,colosseum,home,env:process.env});
await writeFile('public/data/refresh-status.json',JSON.stringify(status)+'\n');
console.log('[daily-refresh] evidence',JSON.stringify(status));
