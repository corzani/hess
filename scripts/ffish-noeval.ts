/**
 * ffish.js (Emscripten + embind) crea alcune funzioni con `new Function`, cioè `eval`. La pagina dell'app
 * lo vieta (CSP senza 'unsafe-eval'), e va bene così. Queste sostituzioni fanno le stesse cose con delle
 * chiusure, come il codice che Emscripten genera con -sDYNAMIC_EXECUTION=0.
 * Se una sostituzione non trova il suo pezzo (ffish aggiornato), la build si ferma: meglio che un'app rotta.
 */
const PATCHES: [RegExp, string][] = [
  [
    /function createNamedFunction\(name,body\)\{name=makeLegalFunctionName\(name\);return new Function\([^]*?\)\(body\)\}/,
    'function createNamedFunction(name,body){name=makeLegalFunctionName(name);return{[name]:function(){return body.apply(this,arguments)}}[name]}',
  ],
  [
    /function makeDynCaller\(dynCall\)\{[^]*?return new Function\("dynCall","rawFunction",body\)\(dynCall,rawFunction\)\}/,
    'function makeDynCaller(dynCall){return function(){return dynCall.apply(null,[rawFunction].concat(Array.prototype.slice.call(arguments)))}}',
  ],
  [
    /function craftInvokerFunction\(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc\)\{[^]*?var invokerFunction=new_\(Function,args1\)\.apply\(null,args2\);return invokerFunction\}/,
    `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;
for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}
var returns=argTypes[0].name!=="void";var expected=argCount-2;
return function(){
if(arguments.length!==expected){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expected+" args!")}
var destructors=needsDestructorStack?[]:null;var thisWired;var wired=[];
if(isClassMethodFunc){thisWired=argTypes[1].toWireType(destructors,this)}
for(var j=0;j<expected;++j){wired.push(argTypes[j+2].toWireType(destructors,arguments[j]))}
var rv=cppInvokerFunc.apply(null,[cppTargetFunc].concat(isClassMethodFunc?[thisWired]:[],wired));
if(needsDestructorStack){runDestructors(destructors)}else{for(var k=isClassMethodFunc?1:2;k<argTypes.length;++k){if(argTypes[k].destructorFunction!==null){argTypes[k].destructorFunction(k===1?thisWired:wired[k-2])}}}
if(returns){return argTypes[0].fromWireType(rv)}
}}`,
  ],
];

export function removeEval(code: string): string {
  for (const [re, fix] of PATCHES) {
    if (!re.test(code)) throw new Error(`ffish.js: non trovo il pezzo da sostituire (${re.source.slice(0, 40)}…)`);
    code = code.replace(re, () => fix);
  }
  if (/new Function|new_\(Function/.test(code)) throw new Error('ffish.js usa ancora eval');
  return code;
}
