'use strict';
const DB='atwiki-style-memo-db-v1',STORE='notes',main=document.getElementById('main');let lastEditField=null;let db=null,notes=[],page='home',currentId=null,editingId=null,searchText='',categoryFilter='',historyStack=[],ready=false,loadError=false;
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random();
function openDB(){return new Promise((res,rej)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:'id'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function all(){return new Promise((res,rej)=>{const r=db.transaction(STORE).objectStore(STORE).getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function write(fn){return new Promise((res,rej)=>{const tx=db.transaction(STORE,'readwrite');try{fn(tx.objectStore(STORE))}catch(e){rej(e);return}tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error)})}
async function reload(){notes=(await all()).sort((a,b)=>b.updated-a.updated)}
function toast(t){const el=$('#toast');el.textContent=t;el.classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.add('hidden'),2500)}
function date(ts){return new Date(ts||Date.now()).toLocaleDateString('ja-JP',{year:'numeric',month:'long',day:'numeric'})}
function icon(name){const paths={bookmark:'<path d="M6 3h12v18l-6-4-6 4z"/>',edit:'<path d="M4 20h4l12-12-4-4L4 16zM14 6l4 4"/>',share:'<path d="M12 16V3m-5 5 5-5 5 5M5 14v6h14v-6"/>',back:'<path d="m15 18-6-6 6-6"/>',trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',plus:'<path d="M12 4v16M4 12h16"/>'};return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`}
function linkify(text){
 // Parse wiki links before HTML escaping to avoid double-encoding apostrophes.
 return String(text??'').split(/(\[\[[^\]\n]+\]\])/g).map(part=>{
  const match=part.match(/^\[\[([^\]\n]+)\]\]$/);
  if(!match)return esc(part);
  const [target,display]=match[1].split(/\|(.*)/s);
  const name=target.trim(),label=(display===undefined?name:display.trim());
  let url='';try{if(name.startsWith('wiki:')){const d=name.slice(5);url=/^https?:\/\//i.test(d)?new URL(d).href:'https://ja.wikipedia.org/wiki/'+encodeURIComponent(d.replace(/ /g,'_'))}else if(/^https?:\/\//i.test(name))url=new URL(name).href}catch{}if(url)return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(display===undefined?name.replace(/^wiki:/,''):label)}</a>`;const n=notes.find(x=>x.title===name);
  return `<a href="#" class="${n?'':'missing'}" data-link="${esc(name)}">${esc(label)}</a>`;
 }).join('');
}
function inline(text){return linkify(text).replace(/\*\*([^*\n]+)\*\*/g,'<strong>$1</strong>').replace(/\n/g,'<br>')}
function tableCell(text){return String(text).split(/<br\s*\/?\s*>/i).map(part=>inline(part)).join('<br>')}
function richParagraph(lines){
 const raw=lines.join('\n');if(raw.startsWith('@@RICH:')){try{return cleanRich(decodeURIComponent(raw.slice(7)))}catch{}}
 const source=String(lines.join('\n')).replace(/\r\n?/g,'\n');
 const out=[];let paragraph=[];let table=[];
 const flushParagraph=()=>{if(paragraph.some(x=>x.trim()))out.push(`<p>${inline(paragraph.join('\n').trim())}</p>`);paragraph=[]};
 const flushTable=()=>{if(!table.length)return;const rows=table.map(line=>line.trim().replace(/^\|/,'').replace(/\|\s*$/,'').split(/\|(?![^\[]*\]\])/).map(x=>x.trim()));const sep=rows.length>1&&rows[1].every(x=>/^:?-{3,}:?$/.test(x));const data=sep?rows.filter((_,i)=>i!==1):rows;const width=data[0]?.length||0;if(width){out.push('<div class="wiki-table-scroll"><table class="wiki-table"><tbody>'+data.map((row,i)=>'<tr>'+Array.from({length:width},(_,j)=>row[j]||'').map(cell=>`<${i===0?'th':'td'}>${tableCell(cell)}</${i===0?'th':'td'}>`).join('')+'</tr>').join('')+'</tbody></table></div>')}else out.push(`<p>${inline(table.join('\n'))}</p>`);table=[]};
 for(const line of source.split('\n')){
  if(/^\s*\|/.test(line)){flushParagraph();table.push(line);continue}
  if(table.length&&line.trim()&&!/^\s*==/.test(line)){table[table.length-1]+='<br>'+line.trim();continue}
  flushTable();if(!line.trim()){flushParagraph()}else paragraph.push(line);
 }
 flushTable();flushParagraph();return out.join('');
}
function sections(body,n){const parsed=articleParts(n||{body});return {lead:richParagraph(parsed.lead.split('\n')),sections:parsed.items.map((x,i)=>`<section class="at-section"><${x.level===3?'h3':'h2'} class="${x.level===3?'at-sub':'at-major'}">${inline(x.heading)} <button type="button" class="at-pencil" data-action="edit-part" data-index="${i}" aria-label="見出しを編集">${icon('edit')}</button></${x.level===3?'h3':'h2'}><div class="article">${richParagraph(x.text.split('\n'))}</div></section>`).join('')}}
function searchableBody(body){return String(body||'').replace(/@@RICH:([^\n]*)/g,(_,v)=>{try{const t=document.createElement('template');t.innerHTML=cleanRich(decodeURIComponent(v));return t.content.textContent}catch{return ''}})}
function row(n){return `<a class="list-row" href="#" data-open="${esc(n.id)}"><strong>${inline(n.title)}</strong><p>${esc((n.description||searchableBody(n.body)||'').replace(/==/g,'').replace(/\s+/g,' ').slice(0,100))}</p><span class="meta">${esc(n.category||'未分類')} · ${date(n.updated)}</span></a>`}
function title(t,sub=''){return `<h1 class="page-title">${inline(t)}</h1>${sub?`<p class="subtitle">${inline(sub)}</p>`:''}<hr class="rule">`}
function tools(n){return `<div class="tools"><span class="meta">文<small> A</small></span><div class="tool-group"><button class="tool ${n.favorite?'selected':''}" data-action="favorite" aria-label="お気に入り">${icon('bookmark')}</button><button class="tool" data-action="edit" aria-label="編集">${icon('edit')}</button><button class="tool" data-action="share" aria-label="共有">${icon('share')}</button></div></div>`}
function parseInfo(text){
 const lines=String(text||'').split(/\r?\n/);const entries=[];
 for(const raw of lines){const line=raw.trim();if(!line)continue;
  if(/^\s+/.test(raw)&&entries.length&&!entries.at(-1).group){entries.at(-1).value+='\n'+line;continue}
  const group=line.match(/^(?:【(.+?)】|\[\[(.+?)\]\]|#{2}\s+(.+))$/);
  if(group){let groupText=(group[1]||group[2]||group[3]).trim(),color=null;const custom=groupText.match(/^#([0-9a-fA-F]{6})\|([\s\S]+)$/);if(custom){color='#'+custom[1];groupText=custom[2]}entries.push({group:groupText,color});continue}
  const masked=line.replace(/\[\[[^\]\n]+\]\]/g,m=>' '.repeat(m.length));const i=masked.search(/[：:]/);
  if(i>0){
   entries.push({label:line.slice(0,i).trim(),value:line.slice(i+1).trim()});
  }else{
   // A line without a colon continues the preceding value, until the next heading or item.
   const previous=entries[entries.length-1];
   if(previous&&!previous.group)previous.value+='\n'+line;
  }
 }
 return entries;
}
function infoEntries(n){return parseInfo(n?.info)}
function info(n){const entries=infoEntries(n);
 if(!entries.length&&!n.image)return '';
 return `<aside class="infobox">${n.showInfoTitle===false?'':`<div class="infobox-title">${inline(n.title)}</div>`}${n.image?`<img src="${esc(n.image)}" alt="${esc(n.title)}の画像">`:''}${entries.length?`<table><tbody>${entries.map(e=>e.group?`<tr class="infobox-group"${e.color?` style="--group-color:${esc(e.color)}"`:""}><th colspan="2">${inline(e.group)}</th></tr>`:`<tr><th>${inline(e.label)}</th><td>${e.value.split('\n').map(part=>inline(part)).join('<br>')}</td></tr>`).join('')}</tbody></table>`:''}</aside>`
}
function infoEditorRow(e){return `<div class="info-edit-row" data-kind="${e.group!==undefined?'group':'row'}"><div class="info-edit-head"><strong>${e.group!==undefined?'大項目':'項目'}</strong><button type="button" class="btn small" data-action="info-up">↑</button><button type="button" class="btn small" data-action="info-down">↓</button><button type="button" class="btn small danger" data-action="info-remove">削除</button></div>${e.group!==undefined?`<input class="input info-label" aria-label="大項目名" placeholder="大項目名" value="${esc(e.group)}"><label class="group-color-picker">背景色 <input class="info-color" type="color" value="${/^#[0-9a-f]{6}$/i.test(e.color||'')?e.color:'#e7e4f6'}"></label>`:`<input class="input info-label" aria-label="項目名" placeholder="項目名（例：家族構成）" value="${esc(e.label)}"><textarea class="input info-value" rows="3" aria-label="内容" placeholder="内容（自由に改行できます）">${esc(e.value)}</textarea>`}</div>`}
function collectInfo(){return [...document.querySelectorAll('#info-editors .info-edit-row')].map(el=>{const name=el.querySelector('.info-label').value.trim();if(el.dataset.kind==='group')return name?'【'+el.querySelector('.info-color').value+'|'+name+'】':'';const value=el.querySelector('.info-value').value.replace(/\r\n?/g,'\n');return name?name+'：'+value.replace(/\n/g,'\n  '):value.trim()?'内容：'+value.replace(/\n/g,'\n  '):''}).filter(Boolean).join('\n')}
function splitLegacy(body){const lead=[],items=[];let part=null;for(const line of String(body||'').split(/\r?\n/)){const m=line.match(/^(={2,3})\s+(.+?)\s+\1\s*$/);if(m){part={heading:m[2],level:m[1].length,lines:[]};items.push(part)}else (part?part.lines:lead).push(line)}return {lead:lead.join('\n').trim(),items:items.map(x=>({heading:x.heading,level:x.level,text:x.lines.join('\n').trim()}))}}
function editorTools(){return `<div class="rich-toolbar global-tools"><button type="button" class="btn small" data-action="format-bold"><b>B</b> 太字</button><button type="button" class="btn small" data-action="format-link">🔗 記事リンク</button><span class="hint">文字を選択して使えます</span></div>`}

function cleanRich(html){const t=document.createElement('template');t.innerHTML=html;const allowed=new Set(['P','DIV','BR','B','STRONG','I','EM','U','UL','OL','LI','A','TABLE','TBODY','THEAD','TR','TH','TD','SPAN','BLOCKQUOTE']);function walk(node){if(node.nodeType===3)return esc(node.nodeValue);if(node.nodeType!==1)return '';if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','IMG'].includes(node.tagName))return '';const content=[...node.childNodes].map(walk).join('');if(!allowed.has(node.tagName))return content;const tag=node.tagName.toLowerCase();let attrs='';if(tag==='a'){const target=node.getAttribute('data-link'),href=node.getAttribute('href');if(target)attrs=` href="#" data-link="${esc(target)}" class="${notes.some(n=>n.title===target)?'':'missing'}"`;else if(/^https?:\/\//i.test(href||''))attrs=` href="${esc(href)}" target="_blank" rel="noopener noreferrer"`;else return content;}if(['li','ul'].includes(tag)&&['circle','disc','square'].includes(node.style.listStyleType))attrs=` style="list-style-type:${node.style.listStyleType}"`;if(tag==='table')attrs=' class="wiki-table"';if(tag==='br')return '<br>';return `<${tag}${attrs}>${(['p','div'].includes(tag)&&!content)?'<br>':content}</${tag}>`;}return [...t.content.childNodes].map(walk).join('')}
function linkDialog({selected='',existing=null,onApply,onRemove,onCancel}){
 const modal=document.createElement('div');modal.className='link-modal';
 modal.innerHTML=`<form class="link-panel" role="dialog" aria-modal="true" aria-label="リンクを設定"><h2>リンクを${existing?'編集':'追加'}</h2><fieldset><legend>リンクの種類</legend><label><input type="radio" name="kind" value="internal" checked> @Memo内の記事</label><label><input type="radio" name="kind" value="wiki"> Wikipediaの記事</label><label><input type="radio" name="kind" value="external"> その他のWebサイト</label></fieldset><label class="field" for="link-destination">リンク先の記事名</label><input class="input" id="link-destination" name="dest" required autocomplete="off"><div class="link-results"></div><label class="field" for="link-label">表示名</label><input class="input" id="link-label" name="label" autocomplete="off" placeholder="省略するとリンク先を表示"><p class="hint">表示プレビュー</p><div class="link-preview"></div><p class="link-error" role="alert"></p><div class="actions"><button type="button" class="btn" data-cancel>キャンセル</button>${onRemove?'<button type="button" class="btn danger" data-remove>リンク解除</button>':''}<button class="btn primary" type="submit">${existing?'変更を反映':'リンクを追加'}</button></div></form>`;
 document.body.append(modal);const f=modal.querySelector('form'),dest=f.elements.dest,label=f.elements.label,results=modal.querySelector('.link-results'),error=modal.querySelector('.link-error');
 let kind=existing?.kind||'internal';f.elements.kind.value=kind;dest.value=existing?.dest||selected;label.value=existing?.label??selected;
 function update(){const k=f.elements.kind.value;modal.querySelector('label[for="link-destination"]').textContent=k==='external'?'リンク先URL':k==='wiki'?'Wikipediaの記事名またはURL':'リンク先の記事名';dest.placeholder=k==='external'?'https://...':'記事名を入力';dest.inputMode=k==='external'?'url':'text';modal.querySelector('.link-preview').textContent=label.value||dest.value||'リンク文字';results.replaceChildren();if(k==='internal'){const q=dest.value.toLowerCase();for(const n of notes.filter(n=>n.title.toLowerCase().includes(q)).slice(0,8)){const b=document.createElement('button');b.type='button';b.textContent=n.title;b.onclick=()=>{dest.value=n.title;update()};results.append(b)}}}
 function close(){modal.remove()}
 modal.querySelector('[data-cancel]').onclick=()=>{close();onCancel?.()};modal.querySelector('[data-remove]')?.addEventListener('click',()=>{close();onRemove()});
 f.addEventListener('change',()=>{const k=f.elements.kind.value;if(k!==kind){kind=k;error.textContent='';}update()});f.addEventListener('input',()=>{error.textContent='';update()});
 f.onsubmit=e=>{e.preventDefault();let d=dest.value.trim(),l=label.value.trim();if(!d||/[\]\n|]/.test(d)||/[\]\n]/.test(l)){error.textContent='リンク先または表示名を確認してください。';return}if(kind==='external'||(kind==='wiki'&&/^https?:/i.test(d))){try{const u=new URL(d);if(!['http:','https:'].includes(u.protocol)||(kind==='wiki'&&!/(^|\.)wikipedia\.org$/i.test(u.hostname)))throw Error();d=u.href}catch{error.textContent='有効なURLを入力してください。';return}}if(kind==='internal'&&/^(wiki:|https?:\/\/)/i.test(d)){error.textContent='リンクの種類を確認してください。';return}const target=kind==='wiki'?'wiki:'+d:d;close();onApply(target,l||d)};update();
}
function existingLink(a){const target=a.getAttribute('data-link');if(target)return {kind:'internal',dest:target,label:a.textContent};const href=a.getAttribute('href')||'';let kind='external';try{if(/(^|\.)wikipedia\.org$/i.test(new URL(href).hostname))kind='wiki'}catch{}return {kind,dest:href,label:a.textContent}}
function textLinkDialog(area){const st=area.selectionStart,en=area.selectionEnd,selected=area.value.slice(st,en);linkDialog({selected,onApply:(target,label)=>{area.setRangeText('[['+target+'|'+label+']]',st,en,'end');area.focus();area.dispatchEvent(new Event('input',{bubbles:true}))},onCancel:()=>area.focus()})}
function openRich(area){const original=area.value;const modal=document.createElement('div');modal.className='rich-full';modal.innerHTML=`<div class="rich-head"><button data-rich="cancel">戻る</button><strong>本文を編集</strong><button data-rich="done">完了</button></div><div class="rich-bar">${[['bold','B 太字'],['list','●'],['circle','○'],['square','■'],['nest','字下げ'],['unnest','字上げ'],['link','リンク'],['table','表'],['row','＋行'],['col','＋列'],['undo','↶'],['redo','↷']].map(([a,b])=>`<button data-rich="${a}">${b}</button>`).join('')}</div><div class="rich-body article" contenteditable="true" role="textbox" aria-multiline="true" enterkeyhint="enter"></div>`;document.body.append(modal);const ed=modal.querySelector('.rich-body');if(area.id==='body')modal.querySelector('.rich-head strong').textContent='紹介文を編集';ed.innerHTML=cleanRich(richParagraph(original.split('\n')))||'<p><br></p>';let range=null,changed=false;const vv=window.visualViewport,old=document.body.style.overflow;document.body.style.overflow='hidden';function fit(){modal.style.height=(vv?.height||innerHeight)+'px';modal.style.top=(vv?.offsetTop||0)+'px'}fit();vv?.addEventListener('resize',fit);vv?.addEventListener('scroll',fit);function remember(){const sel=getSelection();if(sel.rangeCount&&ed.contains(sel.anchorNode)&&ed.contains(sel.focusNode))range=sel.getRangeAt(0).cloneRange()}function restore(){ed.focus();const sel=getSelection();if(range){sel.removeAllRanges();sel.addRange(range)}else{sel.selectAllChildren(ed);sel.collapseToEnd()}}function close(){vv?.removeEventListener('resize',fit);vv?.removeEventListener('scroll',fit);document.removeEventListener('selectionchange',remember);modal.remove();document.body.style.overflow=old}document.addEventListener('selectionchange',remember);ed.addEventListener('input',()=>changed=true);ed.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault()});ed.addEventListener('paste',e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))});modal.addEventListener('mousedown',e=>{if(e.target.closest('.rich-bar button'))e.preventDefault()});modal.addEventListener('click',e=>{const b=e.target.closest('[data-rich]');if(!b)return;const a=b.dataset.rich;if(a==='cancel'){if(!changed||confirm('変更を破棄しますか？'))close();return}if(a==='done'){if(changed)area.value='@@RICH:'+encodeURIComponent(cleanRich(ed.innerHTML));close();return}restore();const sel=getSelection();const anchor=sel.anchorNode?.nodeType===1?sel.anchorNode:sel.anchorNode?.parentElement;if(a==='link'){
 const saved=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;const candidate=anchor?.closest('a');const existing=candidate&&ed.contains(candidate)&&candidate.contains(sel.focusNode)?candidate:null;
 function reset(){range=saved;restore()}
 linkDialog({selected:sel.toString(),existing:existing?existingLink(existing):null,onCancel:reset,onApply:(target,label)=>{reset();if(existing&&existing.isConnected){const r=document.createRange();r.selectNode(existing);sel.removeAllRanges();sel.addRange(r)}document.execCommand('insertHTML',false,linkify('[['+target+'|'+label+']]'));changed=true;remember()},onRemove:existing?()=>{reset();const r=document.createRange();r.selectNode(existing);sel.removeAllRanges();sel.addRange(r);document.execCommand('insertText',false,existing.textContent);changed=true;remember()}:null});return
 }else if(a==='table'){const cols=Number(prompt('列数（2〜12）','3')),rows=Number(prompt('行数（見出し含む、2〜50）','3'));if(!Number.isInteger(cols)||cols<2||cols>12||!Number.isInteger(rows)||rows<2||rows>50)return;restore();document.execCommand('insertHTML',false,'<table class="wiki-table"><tbody>'+Array.from({length:rows},(_,i)=>'<tr>'+Array.from({length:cols},()=>i===0?'<th>項目</th>':'<td><br></td>').join('')+'</tr>').join('')+'</tbody></table><p><br></p>')}else if(a==='row'||a==='col'){const table=anchor?.closest('table');if(!table||!ed.contains(table)){alert('先に表のセルを選択してください');return}if(a==='row'){const r=table.insertRow();for(let i=0;i<table.rows[0].cells.length;i++)r.insertCell().innerHTML='<br>'}else [...table.rows].forEach((r,i)=>{const c=document.createElement(i===0?'th':'td');c.innerHTML=i===0?'項目':'<br>';r.append(c)})}else if(['list','circle','square','nest','unnest'].includes(a)){
 const currentLi=()=>{const n=getSelection().anchorNode;const li=(n?.nodeType===1?n:n?.parentElement)?.closest('li');return li&&ed.contains(li)?li:null};
 const marker=li=>li.style.listStyleType||getComputedStyle(li).listStyleType;
 if(a==='nest'||a==='unnest'){
  const li=currentLi();if(!li){alert('先に箇条書きの項目を選択してください');return}
  const parent=li.parentElement,style=marker(li),saved=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;
  // A range in a moved DOM node can collapse; retain its original endpoints.
  const points=saved?[saved.startContainer,saved.startOffset,saved.endContainer,saved.endOffset]:null;
  if(a==='nest'){
   const prev=li.previousElementSibling;if(!prev||prev.tagName!=='LI'){return}
   let sub=[...prev.children].find(x=>x.tagName===parent.tagName);if(!sub){sub=document.createElement(parent.tagName);prev.append(sub)}sub.append(li);
  }else{
   const owner=parent.parentElement;if(owner?.tagName!=='LI')return;
   const following=[];for(let next=li.nextElementSibling;next;next=next.nextElementSibling)following.push(next);
   if(following.length){const tail=document.createElement(parent.tagName);following.forEach(x=>tail.append(x));li.append(tail)}
   owner.after(li);if(!parent.children.length)parent.remove();
  }
  if(['disc','circle','square'].includes(style))li.style.listStyleType=style;
  try{const r=document.createRange();r.setStart(points[0],points[1]);r.setEnd(points[2],points[3]);sel.removeAllRanges();sel.addRange(r)}catch{const r=document.createRange();r.selectNodeContents(li);r.collapse(true);sel.removeAllRanges();sel.addRange(r)}
 }else{
  const style={list:'disc',circle:'circle',square:'square'}[a];
  const selectedItems=()=>{const r=sel.rangeCount?sel.getRangeAt(0):null;if(!r||r.collapsed)return [currentLi()].filter(Boolean);return [...ed.querySelectorAll('li')].filter(li=>[...li.childNodes].some(n=>!(n.nodeType===1&&['UL','OL'].includes(n.tagName))&&r.intersectsNode(n)))};
  let items=selectedItems();if(!items.length){document.execCommand('insertUnorderedList',false,null);items=selectedItems()}
  for(const li of items)li.style.listStyleType=style;
 }
 }else document.execCommand(a,false,null);changed=true;remember()})}

function sectionInputs(items){return items.map((item,i)=>`<div class="section-editor"><div class="section-editor-head"><select class="section-level input" aria-label="見出しの階層"><option value="2" ${item.level!==3?'selected':''}>大見出し</option><option value="3" ${item.level===3?'selected':''}>小見出し</option></select><button type="button" class="btn small" data-action="part-up">↑</button><button type="button" class="btn small" data-action="part-down">↓</button><button type="button" class="btn small danger" data-action="remove-section">削除</button></div><input class="input section-heading" placeholder="見出し名" value="${esc(item.heading)}"><button type="button" class="btn" data-action="rich-edit">✎ 本文を編集</button><textarea class="section-text" hidden>${esc(item.text)}</textarea></div>`).join('')}


let tableEdit=null;
function tableLines(text){
 const lines=text.split('\n');let groups=[],start=-1,end=-1;
 for(let i=0;i<lines.length;i++){
  if(/^\s*\|/.test(lines[i])){if(start<0)start=i;end=i}
  else if(start>=0)break;
 }
 return start<0?null:{start,end,lines,raw:lines.slice(start,end+1)};
}
function openTableEditor(area){
 const found=tableLines(area.value);
 const rows=found?found.raw.map(line=>line.trim().replace(/^\|/,'').replace(/\|\s*$/,'').split('|').map(v=>v.trim().replace(/<br\s*\/?\s*>/gi,'\n'))):[['項目1','項目2','項目3'],['','','']];
 const separator=rows.length>1&&rows[1].every(x=>/^:?-{3,}:?$/.test(x));
 if(separator)rows.splice(1,1);
 const cols=Math.max(2,...rows.map(r=>r.length));
 rows.forEach(r=>{while(r.length<cols)r.push('')});
 tableEdit={area,found,rows};
 const modal=document.createElement('div');modal.className='table-modal';modal.id='table-modal';
 modal.innerHTML=`<div class="table-dialog" role="dialog" aria-modal="true" aria-label="表の編集"><div class="table-dialog-head"><div><strong>表を編集</strong><p>セルをタップして入力。改行キーでセル内改行できます。</p></div><button type="button" class="btn small" data-table="cancel">閉じる</button></div><div class="table-grid-wrap" id="table-grid-wrap"><div id="table-grid"></div></div><div class="table-controls"><button type="button" class="btn small" data-table="row">＋ 行</button><button type="button" class="btn small" data-table="column">＋ 列</button><button type="button" class="btn small" data-table="remove-row">－ 最終行</button><button type="button" class="btn small" data-table="remove-column">－ 最終列</button></div><p class="hint">1行目は見出し。リンクは [[記事名]]、太字は **文字** と入力できます。</p><div class="table-dialog-actions"><button type="button" class="btn" data-table="cancel">キャンセル</button><button type="button" class="btn primary" data-table="save">本文に反映</button></div></div>`;
 document.body.appendChild(modal);drawTableGrid();
}
function syncTableGrid(){
 if(!tableEdit)return;
 document.querySelectorAll('#table-grid textarea[data-r]').forEach(el=>{tableEdit.rows[+el.dataset.r][+el.dataset.c]=el.value});
}
function drawTableGrid(){
 const wrap=document.getElementById('table-grid');if(!wrap||!tableEdit)return;
 const rows=tableEdit.rows,cols=rows[0].length;
 wrap.style.setProperty('--cols',cols);
 wrap.innerHTML=rows.map((row,r)=>row.map((value,c)=>`<label class="table-cell-editor"><span>${r===0?'見出し':'行 '+r} · 列 ${c+1}</span><textarea rows="3" data-r="${r}" data-c="${c}" aria-label="${r===0?'見出し':'行'+r} 列${c+1}">${esc(value)}</textarea></label>`).join('')).join('');
}
document.addEventListener('click',e=>{
 const btn=e.target.closest('[data-table]');if(!btn)return;
 const action=btn.dataset.table;if(!tableEdit)return;
 if(action==='cancel'){document.getElementById('table-modal')?.remove();tableEdit=null;return}
 syncTableGrid();const rows=tableEdit.rows;
 if(action==='row')rows.push(Array(rows[0].length).fill(''));
 if(action==='column')rows.forEach(r=>r.push(''));
 if(action==='remove-row'&&rows.length>2)rows.pop();
 if(action==='remove-column'&&rows[0].length>2)rows.forEach(r=>r.pop());
 if(action==='save'){
  const encode=v=>String(v).replace(/\r\n?/g,'\n').replace(/\n/g,'<br>').replace(/\|/g,'｜');
  const lines=[rows[0],rows[0].map(()=>'---'),...rows.slice(1)].map(row=>'| '+row.map(encode).join(' | ')+' |');
  const newTable=lines.join('\n'),area=tableEdit.area,found=tableEdit.found;
  if(found){const all=area.value.split('\n');all.splice(found.start,found.end-found.start+1,newTable);area.value=all.join('\n')}
  else{const pos=area.selectionStart;const prefix=area.value.slice(0,pos),suffix=area.value.slice(pos);area.value=prefix+(prefix&&!prefix.endsWith('\n')?'\n':'')+newTable+'\n'+suffix}
  area.dispatchEvent(new Event('input',{bubbles:true}));
  document.getElementById('table-modal')?.remove();tableEdit=null;area.focus();toast('表を本文に反映しました');return;
 }
 drawTableGrid();
});

function collectSections(){return [...main.querySelectorAll('.section-editor')].map(el=>({level:Number(el.querySelector('.section-level').value),heading:el.querySelector('.section-heading').value.trim(),text:el.querySelector('.section-text').value.trim()})).filter(x=>x.heading||x.text)}
function listField(value){return String(value||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}
function articleParts(n){
 const parsed=splitLegacy(n?.body),extra=n?.extras||{};
 for(const [heading,key] of [['関連項目','related'],['脚注','footnotes'],['外部リンク','external']]){
  const entries=listField(extra[key]);if(!entries.length)continue;
  const html='<ul>'+entries.map(v=>'<li>'+(key==='external'&&/^https?:\/\//i.test(v)?`<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">${esc(v)}</a>`:inline(v))+'</li>').join('')+'</ul>';
  parsed.items.push({heading,level:2,text:'@@RICH:'+encodeURIComponent(cleanRich(html))});
 }
 return parsed;
}
function render(){if(loadError){main.innerHTML=`${title('データを読み込めませんでした')}<p class="notice">保存データを開けませんでした。データが消えたわけではありません。</p><button class="btn" data-action="retry">再試行</button>`;return}if(!ready){main.innerHTML=`${title('@Memo')}<p>読み込み中…</p>`;return}let html='';
if(page==='home'){html=title('メインページ','自分だけの百科事典を作りましょう。')+`<p class="lead">@Memoは、あなたが調べたことや覚えておきたいことを、Wiki形式の記事として保存できるアプリです。</p><button class="btn primary new-cta" data-action="new">＋ 新しい記事を作成</button><h2 class="section-title">最近更新した記事</h2>${notes.length?notes.slice(0,10).map(row).join(''):'<div class="empty">まだ記事がありません。<br>「新しい記事を作成」から最初の記事を書いてみましょう。</div>'}<h2 class="section-title">カテゴリ</h2>${[...new Set(notes.map(n=>n.category).filter(Boolean))].map(c=>`<button class="category" data-category="${esc(c)}">${esc(c)}</button>`).join('')||'<p class="subtitle">記事を作るとカテゴリが表示されます。</p>'}<h2 class="section-title">すべての記事（${notes.length}）</h2>${notes.map(row).join('')}`}
else if(page==='article'){const n=notes.find(x=>x.id===currentId);if(!n){page='home';render();return}const content=sections(n.body,n);html=`<div class="meta">@Memo</div>`+title(n.title,n.description||'')+`<div class="article-meta"><span>最終更新：${date(n.updated)}</span></div>`+tools(n)+(n.category?`<div class="breadcrumb"><a href="#" data-category="${esc(n.category)}">${esc(n.category)}</a> › <strong>${inline(n.title)}</strong></div>`:'')+`${info(n)}<div class="article">${content.lead}</div>${content.sections}<div class="updated">◷ 最終更新：${date(n.updated)}</div><h2 class="section-title">関連記事</h2>${related(n).map(row).join('')||'<p class="subtitle">関連記事はありません。</p>'}<div class="actions"><button class="btn" data-action="back">← 戻る</button><button class="btn danger" data-action="delete">記事を削除</button></div>`}
else if(page==='search'){const found=notes.filter(n=>(n.title+' '+searchableBody(n.body)+' '+n.category+' '+(n.description||'')).toLowerCase().includes(searchText.toLowerCase()));html=title('検索','記事のタイトル・本文・カテゴリから探す')+`<div class="searchbox"><input id="search-input" aria-label="検索キーワード" placeholder="記事を検索" value="${esc(searchText)}"><button data-action="clear-search">消去</button></div><div id="search-results"><p class="meta">${found.length}件の記事</p>${found.map(row).join('')||'<div class="empty">該当する記事はありません。</div>'}</div>`}
else if(page==='categories'){const cats=[...new Set(notes.map(n=>n.category||'未分類'))];html=title('カテゴリ一覧')+(cats.map(c=>`<button class="category" data-category="${esc(c)}">${esc(c)}（${notes.filter(n=>(n.category||'未分類')===c).length}）</button>`).join('')||'<div class="empty">カテゴリはありません。</div>')}
else if(page==='favorites'){html=title('お気に入り')+(notes.filter(n=>n.favorite).map(row).join('')||'<div class="empty">お気に入りの記事はまだありません。</div>')}
else if(page==='edit'){const n=notes.find(x=>x.id===editingId),legacy=articleParts(n),extras=n?.extras||{};html=title(n?'記事を編集':'新しい記事を作成')+`<form id="editor"><p class="notice">以下の入力欄に直接書いて保存できます。歴史・事業・役員などの見出しも個別に編集できます。</p>${editorTools()}<label class="field" for="title">記事タイトル *</label><input id="title" class="input" maxlength="150" required value="${esc(n?.title||'')}"><label class="field" for="description">短い説明</label><input id="description" class="input" maxlength="200" value="${esc(n?.description||'')}"><label class="field" for="category">カテゴリ</label><input id="category" class="input" maxlength="80" value="${esc(n?.category||'')}"><h2 class="edit-group-title">記事の紹介文</h2><button type="button" class="btn" data-action="rich-lead">✎ 紹介文を編集</button><textarea id="body" hidden>${esc(legacy.lead)}</textarea><h2 class="edit-group-title">記事の見出しと内容</h2><p class="hint">各項目に直接入力してください。文字を選んで「太字」、表は「表を編集」でセルごとに入力できます。表のセル内で改行するには &lt;br&gt; を入力してください。不要な見出しは削除できます。</p><div id="section-editors">${sectionInputs(legacy.items)}</div><button type="button" class="btn" data-action="add-section">＋ 大見出しを追加</button><button type="button" class="btn" data-action="add-sub">＋ 小見出しを追加</button><h2 class="edit-group-title">関連記事</h2><textarea id="relatedPages" class="input" rows="3" placeholder="関連記事のタイトルを1行に1件">${esc(extras.relatedPages||'')}</textarea><h2 class="edit-group-title">情報ボックス</h2><label class="info-title-toggle"><input id="show-info-title" type="checkbox" ${n?.showInfoTitle===false?'':'checked'}> 情報ボックスの上部に記事タイトルを表示する</label><p class="hint">チェックを外すと、画像の「〇〇〇〇」のようなタイトル欄を非表示にします。記事自体のタイトルは残ります。</p><label class="field">大項目と項目・内容</label><p class="hint">項目名と内容を別々に入力します。内容には「：」や改行を自由に使えます。</p><div class="rich-toolbar"><button type="button" class="btn small" data-action="format-bold"><b>B</b> 太字</button><button type="button" class="btn small" data-action="format-link">🔗 リンク</button></div><div id="info-editors">${infoEntries(n).map(infoEditorRow).join('')}</div><div class="rich-toolbar"><button type="button" class="btn small" data-action="info-group">＋ 大項目</button><button type="button" class="btn small" data-action="info-row">＋ 項目と内容</button></div><label class="field" for="image">情報ボックスの画像</label><input id="image" class="input" type="file" accept="image/*">${n?.image?'<label><input type="checkbox" id="remove-image"> 既存の画像を削除する</label>':''}<div class="actions"><button class="btn primary" type="submit">記事を保存</button><button class="btn" type="button" data-action="cancel">キャンセル</button></div></form>`}
else if(page==='settings'){html=title('設定')+`<h2 class="section-title">バックアップ</h2><p class="subtitle">記事数：${notes.length}件。データはこの端末のブラウザ内に保存されます。</p><div class="actions"><button class="btn" data-action="export">JSONバックアップを保存</button><button class="btn" data-action="import">バックアップから復元</button></div><div class="notice">復元すると現在の記事を置き換えます。更新前にはバックアップを保存してください。</div><h2 class="section-title">アプリについて</h2><p class="subtitle">@Memo Ver.1.5 · ライトモード専用 · PWA対応</p>`}
main.innerHTML=html;window.scrollTo(0,0)}
function related(n){const names=[...String(n.body+'\n'+(n.extras?.related||'')).matchAll(/\[\[([^\]]+)\]\]/g)].map(m=>m[1]).concat(listField(n.extras?.relatedPages));return notes.filter(x=>x.id!==n.id&&(names.includes(x.title)||(n.category&&x.category===n.category))).slice(0,4)}
// Persist scroll positions in browser history so native iOS swipe-back restores the prior article.
const navKey='wiki-memo-navigation';
function restoreScroll(y){requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top:Math.max(0,y||0),behavior:'instant'})))}
function rememberPosition(){if(history.state?.app===navKey)history.replaceState({...history.state,page,currentId,scrollY:window.scrollY},'')}
function go(p,push=true,nextId=currentId){
 if(push)rememberPosition();
 page=p;currentId=nextId;render();
 const state={app:navKey,page,currentId,scrollY:0};
 if(push)history.pushState(state,'');else history.replaceState(state,'');
}
function back(){if(history.state?.app===navKey&&history.length>1){history.back();return}go('home',false,null)}
window.addEventListener('popstate',e=>{
 if(e.state?.app===navKey){page=e.state.page||'home';currentId=e.state.currentId||null;render();restoreScroll(e.state.scrollY)}
 else{page='home';currentId=null;render()}
});
window.addEventListener('pagehide',rememberPosition);
function newArticle(name=''){editingId=null;go('edit');if(name)$('#title').value=name}
function showCategory(c){categoryFilter=c;searchText=c==='未分類'?'':c;go('search')}
function openArticle(id){go('article',true,id)}
async function persist(n){await write(s=>s.put(n));await reload()}
async function imageData(file){if(!file)return null;if(file.size>12*1024*1024)throw Error('画像は12MB以下を選んでください');const img=await createImageBitmap(file);const scale=Math.min(1,1000/Math.max(img.width,img.height));const canvas=document.createElement('canvas');canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);img.close();return canvas.toDataURL('image/jpeg',.78)}
main.addEventListener('focusin',e=>{if(e.target.matches('#editor input:not([type=file]):not([type=color]),#editor textarea'))lastEditField=e.target});
main.addEventListener('click',async e=>{const l=e.target.closest('[data-link]');if(l){e.preventDefault();const n=notes.find(x=>x.title===l.dataset.link);n?openArticle(n.id):newArticle(l.dataset.link);return}const r=e.target.closest('[data-open]');if(r){e.preventDefault();openArticle(r.dataset.open);return}const c=e.target.closest('[data-category]');if(c){showCategory(c.dataset.category);return}const b=e.target.closest('[data-action]');if(!b)return;try{const a=b.dataset.action;if(a==='rich-lead'){openRich($('#body'));return}else if(a==='rich-edit'){openRich(b.closest('.section-editor').querySelector('.section-text'));return}else if(a==='edit-part'){editingId=currentId;go('edit');const el=main.querySelectorAll('.section-editor')[Number(b.dataset.index)];if(el)openRich(el.querySelector('.section-text'));return}else if(a==='part-up'||a==='part-down'){const el=b.closest('.section-editor'),other=a==='part-up'?el.previousElementSibling:el.nextElementSibling;if(other){if(a==='part-up')other.before(el);else other.after(el)}return}else if(a==='add-sub'){const holder=$('#section-editors');holder.insertAdjacentHTML('beforeend',sectionInputs([{heading:'',text:'',level:3}]));holder.lastElementChild.querySelector('.section-heading').focus();return}else if(a==='info-group'||a==='info-row'){const holder=$('#info-editors');holder.insertAdjacentHTML('beforeend',infoEditorRow(a==='info-group'?{group:'',color:'#e7e4f6'}:{label:'',value:''}));holder.lastElementChild.querySelector('.info-label').focus();return}else if(['info-up','info-down','info-remove'].includes(a)){const el=b.closest('.info-edit-row');if(a==='info-remove'){if(confirm('この項目を削除しますか？'))el.remove()}else if(a==='info-up'&&el.previousElementSibling)el.previousElementSibling.before(el);else if(a==='info-down'&&el.nextElementSibling)el.nextElementSibling.after(el);return}else if(a==='format-bold'||a==='format-link'){
 const area=(document.activeElement?.matches('#editor input:not([type=file]):not([type=color]),#editor textarea')?document.activeElement:lastEditField);
 if(!area||!area.isConnected){toast('先に編集したい入力欄をタップしてください');return}
 const st=area.selectionStart,en=area.selectionEnd,selected=area.value.slice(st,en);
 if(a==='format-link'){textLinkDialog(area);return}const insert='**'+(selected||'太字')+'**';
 area.setRangeText(insert,st,en,'select');area.focus();
 }else if(a==='visual-table'){const area=b.closest('.section-editor')?.querySelector('.section-text');if(area)openTableEditor(area);
 }else if(a==='bold'||a==='table'||a==='table3'){const area=b.closest('.section-editor')?.querySelector('.section-text');if(!area)return;const st=area.selectionStart,en=area.selectionEnd;const selected=area.value.slice(st,en);const insert=a==='bold'?'**'+(selected||'太字')+'**':a==='table3'?'| 項目 | 内容1 | 内容2 |\n| --- | --- | --- |\n| 項目1 | 値1 | 値2 |\n| 項目2 | 値3 | 値4 |':'| 項目 | 内容 |\n| --- | --- |\n| 項目1 | 内容1 |\n| 項目2 | 内容2 |';area.setRangeText(insert,st,en,'end');area.focus();area.dispatchEvent(new Event('input',{bubbles:true}));}else if(a==='add-section'){const holder=$('#section-editors');holder.insertAdjacentHTML('beforeend',sectionInputs([{heading:'',text:''}]));holder.lastElementChild.querySelector('.section-heading').focus()}else if(a==='remove-section'){if(confirm('この見出しを削除しますか？'))b.closest('.section-editor').remove()}else if(a==='new')newArticle();else if(a==='edit'){editingId=currentId;go('edit')}else if(a==='back'||a==='cancel')back();else if(a==='favorite'){const n=notes.find(x=>x.id===currentId);await persist({...n,favorite:!n.favorite});render()}else if(a==='share'){if(navigator.share)await navigator.share({title:notes.find(n=>n.id===currentId)?.title||'Wiki Memo',url:location.href});else toast('記事はこの端末内に保存されています')}else if(a==='delete'){if(!confirm('この記事を削除しますか？'))return;await write(s=>s.delete(currentId));await reload();historyStack=[];go('home',false,null);toast('記事を削除しました')}else if(a==='clear-search'){searchText='';render();$('#search-input')?.focus()}else if(a==='retry')await start();else if(a==='export'){const blob=new Blob([JSON.stringify({format:'atlas-wiki-memo',version:1,exportedAt:new Date().toISOString(),notes},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='at-memo-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)}else if(a==='import')$('#import-file').click()}catch(err){console.error(err);toast(err.message||'操作に失敗しました')}});
main.addEventListener('submit',async e=>{if(e.target.id!=='editor')return;e.preventDefault();const title=$('#title').value.trim();if(!title)return toast('タイトルを入力してください');const old=notes.find(n=>n.id===editingId);try{const file=$('#image').files[0];const image=$('#remove-image')?.checked?'':file?await imageData(file):old?.image||'';const n={id:old?.id||uid(),title,description:$('#description').value.trim(),category:$('#category').value.trim(),body:[$('#body').value.trim(),...collectSections().map(x=>'='.repeat(x.level)+' '+(x.heading||'見出し')+' '+ '='.repeat(x.level)+'\n'+x.text)].filter(Boolean).join('\n\n'),extras:{...old?.extras,related:'',footnotes:'',external:'',relatedPages:$('#relatedPages').value},info:collectInfo(),showInfoTitle:$('#show-info-title').checked,image,favorite:old?.favorite||false,created:old?.created||Date.now(),updated:Date.now()};await persist(n);currentId=n.id;page='article';historyStack=[];history.replaceState({app:navKey,page,currentId,scrollY:0},'');render();toast('記事を保存しました')}catch(err){console.error(err);toast('保存できませんでした：'+err.message)}});
main.addEventListener('input',e=>{if(e.target.id==='search-input'){searchText=e.target.value;const found=notes.filter(n=>(n.title+' '+searchableBody(n.body)+' '+n.category+' '+(n.description||'')).toLowerCase().includes(searchText.toLowerCase()));$('#search-results').innerHTML=`<p class="meta">${found.length}件の記事</p>${found.map(row).join('')||'<div class="empty">該当する記事はありません。</div>'}`}});
$('#menu').onclick=()=>$('#drawer').classList.remove('hidden');$('#close-menu').onclick=()=>$('#drawer').classList.add('hidden');$('#drawer').onclick=e=>{if(e.target.id==='drawer')$('#drawer').classList.add('hidden');const b=e.target.closest('[data-nav]');if(!b)return;$('#drawer').classList.add('hidden');b.dataset.nav==='new'?newArticle():go(b.dataset.nav)};$('#search-top').onclick=()=>go('search');$('#new-top').onclick=()=>newArticle();
$('#import-file').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;try{const data=JSON.parse(await file.text());if(data.format!=='atlas-wiki-memo'||data.version!==1||!Array.isArray(data.notes)||!data.notes.every(n=>n&&typeof n.id==='string'&&typeof n.title==='string'&&typeof n.body==='string'&&typeof n.updated==='number'&&typeof n.category==='string'&&typeof n.favorite==='boolean')||new Set(data.notes.map(n=>n.id)).size!==data.notes.length)throw Error('不正なバックアップ');if(!confirm(`${data.notes.length}件の記事を復元します。現在の記事は置き換わります。`))return;await write(s=>{s.clear();data.notes.forEach(n=>s.put(n))});await reload();historyStack=[];go('home',false,null);toast('復元しました')}catch(err){console.error(err);toast('バックアップから復元できませんでした')}};
async function start(){loadError=false;ready=false;render();try{db=await openDB();await reload();ready=true;render();history.replaceState({app:navKey,page,currentId,scrollY:0},'')}catch(err){console.error(err);loadError=true;render()}}
start();if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(console.error));
