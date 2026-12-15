import {fail} from './catalogue.mjs';

export const day=86_400_000, india=330*60_000;
export const date=ms=>new Date(ms).toISOString().slice(0,10);
export const dbTime=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ');

export function dayStart(value){
 if(!/^20\d{2}-\d{2}-\d{2}$/.test(value))throw fail(422,'Enter valid dates between 2000 and 2099.');
 const ms=Date.parse(value+'T00:00:00Z');
 if(!Number.isFinite(ms)||date(ms)!==value)throw fail(422,'Enter a valid calendar date.');
 return ms;
}
