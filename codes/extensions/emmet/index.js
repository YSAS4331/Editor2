import { parseEmmet } from './parser.js';
import { generateHTML } from './generator.js';
function completionRule() {
  return Object.freeze({
    id:'extension-emmet', priority:-40, showWithoutPrefix:true,
    match:({source,position,tokens,language,extensions})=>{
      const config=language?.extensions?.Emmet;
      if(!extensions?.has('Emmet')) return false;
      const lineStart=source.lastIndexOf('\n',position-1)+1;
      const line=source.slice(lineStart,position), match=line.match(/^([\t ]*)(\S+)$/);
      if(!match) return false;
      const start=lineStart+match[1].length;
      if(!tokens.some(t=>t.type==='text'&&t.start<=start&&start<t.end)) return false;
      try { parseEmmet(match[2],config?.options??{}); return true; } catch { return false; }
    },
    items:({source,position})=>{
      const lineStart=source.lastIndexOf('\n',position-1)+1;
      const match=source.slice(lineStart,position).match(/^([\t ]*)(\S+)$/);
      return match?[{label:match[2],insertText:match[2],kind:'Emmet',extension:'Emmet',
        detail:'Expand Emmet abbreviation',replaceFrom:lineStart+match[1].length,replaceTo:position}]:[];
    }
  });
}
export function expandEmmet(abbreviation,{indent='  ',options={}}={}) {
  const value=String(abbreviation??'').trim();
  if(!value||value.length>500) return null;
  try { return generateHTML(parseEmmet(value,options),{indent,tags:options.tags,
    classAttrName:options.classAttrName,selfClosingSlash:options.selfClosingSlash}); }
  catch { return null; }
}
export const EmmetExtension=Object.freeze({
  name:'Emmet',
  getCompletionRules(){return [completionRule()];},
  isValidAbbreviation(value,options={}){try{parseEmmet(value,options);return true;}catch{return false;}},
  resolveCompletion(item,{language,indent}){
    if(item.extension!=='Emmet') return null;
    return expandEmmet(item.insertText,{indent,options:language?.extensions?.Emmet?.options??{}});
  },
  processInsertion(result,context) {
    if(context?.item?.extension!=='Emmet') return result;
    const source=context.source??'', from=context.from??0;
    const lineStart=source.lastIndexOf('\n',from-1)+1;
    const baseIndent=source.slice(lineStart,from);
    const lines=result.text.split('\n');
    const cursorLine=result.text.slice(0,result.cursorOffset??result.text.length).split('\n').length-1;
    return {...result,
      text:lines.map((line,index)=>index===0?line:baseIndent+line).join('\n'),
      cursorOffset:(result.cursorOffset??result.text.length)+baseIndent.length*cursorLine
    };
  }
});
export default EmmetExtension;
export {parseEmmet} from './parser.js';
export {generateHTML} from './generator.js';
