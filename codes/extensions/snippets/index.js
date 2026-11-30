/** Optional snippet parser and tab-stop session. */
export function parseSnippet(template) {
 const source=String(template??''),tabstops=[];let text='';
 for(let i=0;i<source.length;){
  if(source[i]!=='$'){text+=source[i++];continue;}
  if(source[i+1]==='$'){text+='$';i+=2;continue;}
  const short=source.slice(i).match(/^\$(\d+)/);
  if(short){const start=text.length;tabstops.push({index:Number(short[1]),start,end:start});i+=short[0].length;continue;}
  if(source[i+1]==='{'){
   const normal=source.slice(i).match(/^\$\{(\d+)(?::([^{}]*))?\}/);
   const choices=source.slice(i).match(/^\$\{(\d+)\|([^{}]*)\|\}/),token=choices??normal;
   if(token){const start=text.length,value=choices?token[2].split(',')[0]:(token[2]??'');
    text+=value;tabstops.push({index:Number(token[1]),start,end:text.length});i+=token[0].length;continue;}
  }
  text+='$';i++;
 }
 tabstops.sort((a,b)=>a.index-b.index||a.start-b.start);
 return Object.freeze({text,tabstops:Object.freeze(tabstops.map(Object.freeze))});
}
export class SnippetSession {
 #stops;#active=0;
 constructor(stops=[],offset=0){
  const groups=new Map();
  for(const stop of stops){if(!Number.isInteger(stop.index)||stop.index<0)continue;
   if(!groups.has(stop.index))groups.set(stop.index,[]);
   groups.get(stop.index).push({start:stop.start+offset,end:stop.end+offset});}
  this.#stops=[...groups].sort(([a],[b])=>a===0?1:b===0?-1:a-b).map(([index,r])=>({index,...r[0]}));
 }
 current(){const s=this.#stops[this.#active];return s?{...s}:null;}
 move(direction=1){const n=this.#active+(direction<0?-1:1);if(n<0||n>=this.#stops.length)return null;this.#active=n;return this.current();}
 update(before,after){
  before=String(before??'');after=String(after??'');if(before===after)return true;
  let p=0;while(p<before.length&&p<after.length&&before[p]===after[p])p++;
  let s=0;while(s<before.length-p&&s<after.length-p&&before[before.length-1-s]===after[after.length-1-s])s++;
  const oldEnd=before.length-s,newEnd=after.length-s,delta=newEnd-oldEnd,active=this.#stops[this.#active];
  for(const stop of this.#stops){
   if(stop===active&&p>=stop.start&&oldEnd<=stop.end)stop.end+=delta;
   else if(oldEnd<=stop.start){stop.start+=delta;stop.end+=delta;}
   else if(p>=stop.start&&oldEnd<=stop.end)stop.end+=delta;
   else if(p<stop.end&&oldEnd>stop.start)return false;
  }return true;
 }
}
function rule(){
 return Object.freeze({id:'extension-snippets',priority:-45,showWithoutPrefix:true,
  match:({source,position,tokens,language,extensions})=>{
   const cfg=language?.extensions?.Snippets;if(!extensions?.has('Snippets'))return false;
   const startLine=source.lastIndexOf('\n',position-1)+1,line=source.slice(startLine,position);
   const m=line.match(/^([\t ]*)(\S+)$/);if(!m||typeof cfg.definitions?.[m[2]]?.text!=='string')return false;
   const at=startLine+m[1].length;return tokens.some(t=>t.type==='text'&&t.start<=at&&at<t.end);
  },
  items:({source,position,language})=>{
   const startLine=source.lastIndexOf('\n',position-1)+1,m=source.slice(startLine,position).match(/^([\t ]*)(\S+)$/);
   const def=language?.extensions?.Snippets?.definitions?.[m?.[2]];
   return m&&typeof def?.text==='string'?[{label:m[2],insertText:m[2],kind:'Snippets',
    extension:'Snippets',detail:'Insert snippet',replaceFrom:startLine+m[1].length,replaceTo:position}]:[];
  }});
}
export const SnippetsExtension=Object.freeze({
 name:'Snippets',
 activate(){
  let session=null,previous='';
  return {
   getCompletionRules(){return [rule()];},
   resolveCompletion(item,{language}){
    if(item.extension!=='Snippets')return null;
    const def=language?.extensions?.Snippets?.definitions?.[item.insertText];
    return def&&typeof def.text==='string'?{text:def.text,cursorOffset:def.cursorOffset}:null;
   },
   processInsertion(result,context){if(!['Emmet','Snippets'].includes(context?.item?.extension))return result;const parsed=parseSnippet(result.text);return {...result,text:parsed.text,tabstops:parsed.tabstops};}},
   beginInsertion({result,offset,value}){session=result.tabstops?.length?new SnippetSession(result.tabstops,offset):null;previous=String(value??'');return session?.current()??null;},
   handleInput({value}){if(!session)return;if(!session.update(previous,value))session=null;previous=value;},
   handleKeydown({event,input,syncSelection}){
    if(!session||event.key!=='Tab'||event.ctrlKey||event.altKey||event.metaKey)return false;
    const stop=session.move(event.shiftKey?-1:1);
    if(!stop){session=null;return false;}
    event.preventDefault();input.setSelectionRange(stop.start,stop.end);syncSelection();input.focus();return true;
   }
  };
 }
});
export default SnippetsExtension;
