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
      if (Object.hasOwn(config?.options?.templates ?? {}, match[2])) return true;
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
  isValidAbbreviation(value,options={}){
    if (Object.hasOwn(options?.templates ?? {}, value)) return true;
    try { parseEmmet(value,options); return true; } catch { return false; }
  },
  resolveCompletion(item,{language,indent}){
    if(item.extension!=='Emmet') return null;
    const options = language?.extensions?.Emmet?.options ?? {};
    const template = options.templates?.[item.insertText];
    if (template && typeof template.text === 'string') {
      return {
        text: template.text,
        cursorOffset: Number.isInteger(template.cursorOffset) ? template.cursorOffset : 0,
        ...(Array.isArray(template.selections) ? { selections: template.selections } : {})
      };
    }
    return expandEmmet(item.insertText,{indent,options});
  },
  processInsertion(result,context) {
    if(context?.item?.extension!=='Emmet') return result;
    const source=context.source??'', from=context.from??0;
    const lineStart=source.lastIndexOf('\n',from-1)+1;
    const baseIndent=source.slice(lineStart,from);
    const lines=result.text.split('\n');
    const adjustOffset = offset => {
      const safe = Math.max(0, Math.min(result.text.length, Number(offset) || 0));
      const line = result.text.slice(0, safe).split('\n').length - 1;
      return safe + baseIndent.length * line;
    };
    return {...result,
      text:lines.map((line,index)=>index===0?line:baseIndent+line).join('\n'),
      cursorOffset:adjustOffset(result.cursorOffset ?? result.text.length),
      ...(Array.isArray(result.selections) ? {
        selections: result.selections.map(selection => ({
          start: adjustOffset(selection.start),
          end: adjustOffset(selection.end)
        }))
      } : {})
    };
  }
});
export default EmmetExtension;
export {parseEmmet} from './parser.js';
export {generateHTML} from './generator.js';
