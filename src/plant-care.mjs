import {escapeHtml as h} from '../public/html.mjs';

import {lightOptions,plantingSpaces,publishedSpaces} from '../public/catalogue-browse.mjs';
const fields={water:'Watering',placement:'Where to grow it',space:'Space when mature'};

export function careEditor(listing,user,profile){
 return `<section id="growing-requirements"><h2>Growing requirements</h2>
 <p>Shared by all variants. Leave fields blank if they don’t apply. Changes only go live when the owner publishes this listing.</p>
 <form method="post" action="/admin/${h(listing.id)}/care-profile">
 <input type="hidden" name="csrf" value="${h(user.csrf)}"><input type="hidden" name="version" value="${listing.version}">
 <label><span id="care-light-label">Light</span><select name="light" aria-labelledby="care-light-label">${Object.entries(lightOptions).map(([id,label])=>
 `<option value="${id}"${id===(profile?.light??'')?' selected':''}>${h(label)}</option>`).join('')}</select></label>
 ${Object.entries(fields).map(([id,label])=>`<label>${h(label)}<input name="${id}" maxlength="180" value="${h(profile?.[id]??'')}"></label>`).join('')}
 <fieldset><legend>Browse by planting space</legend><p>Select tags only after checking the item and its requirements. These tags are not a guarantee that an item fits every site.</p>
 ${Object.entries(plantingSpaces).map(([id,label])=>`<label><input type="checkbox" name="growing_space" value="${id}"${publishedSpaces(profile?.spaces).includes(id)?' checked':''}> ${h(label)}</label>`).join('')}
 </fieldset><button>Save growing requirements draft</button></form></section>`;
}

export function careDetails(profile){
 if(!profile)return '';
 const facts=[
  ['Light',profile.light&&lightOptions[profile.light]],
  ['Planting space tags',publishedSpaces(profile.spaces).map(id=>plantingSpaces[id]).join(', ')],
  ...Object.entries(fields).map(([id,label])=>[label,profile[id]])
 ].filter(([,value])=>value);
 return facts.length?`<section class="growing-details" aria-labelledby="growing-title">
 <h2 id="growing-title">Growing requirements</h2><dl>${facts.map(([label,value])=>`<div><dt>${h(label)}</dt><dd>${h(value)}</dd></div>`).join('')}</dl></section>`:'';
}
