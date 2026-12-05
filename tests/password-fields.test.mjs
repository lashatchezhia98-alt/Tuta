import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {sourceModule} from './source-loader.mjs';

test('confirmation and recovery URLs never use a local or insecure configured address',()=>{
 const {authRedirectBase}=sourceModule('lib/auth-redirect.ts');
 for(const configured of ['http://localhost:3000','https://localhost:3000','https://127.0.0.1:3100','https://[::1]:3000','https://preview.localhost','not a URL','http://tutahealth.ge','https://user:password@tutahealth.ge'])
  assert.equal(authRedirectBase(configured,'https://tutahealth.ge'),'https://tutahealth.ge');
 assert.equal(authRedirectBase('http://localhost:3000','http://localhost:3100'),'https://tutahealth.ge');
 assert.equal(authRedirectBase('https://tutahealth.ge/login?unused=1','https://preview.vercel.app'),'https://tutahealth.ge');
 assert.equal(authRedirectBase(undefined,'https://tutahealth.ge'),'https://tutahealth.ge');
});

function nodes(tree,type){
 if(!tree||typeof tree!=='object')return [];
 return [...(tree.type===type?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(child=>nodes(child,type))];
}
function interactiveModule(path,mocks={},name='default',effect=()=>{}){
 const state=[];let cursor=0;
 const react={useId:()=>':test-password:',useEffect:effect,useState(initial){const slot=cursor++;if(!(slot in state))state[slot]=typeof initial==='function'?initial():initial;return [state[slot],value=>{state[slot]=typeof value==='function'?value(state[slot]):value}];}};
 const Component=sourceModule(path,{...mocks,react})[name];
 return props=>{cursor=0;return Component(props)};
}
const unrelatedAuthImports=Object.fromEntries(['brand-mark','site-social-links','header-actions','cycle-overview','premium-checkout','premium-comparison','health-workspace','library','care-workspace','marketplace','free-calculator'].map(name=>[`@/components/${name}`,{__esModule:true,default:()=>null}]));

test('recovery confirmation is explicit only after acceptance and disappears on edit or SMTP failure',async()=>{
 const originalWindow=globalThis.window;
 let finish;
 let requested=[];
 const render=interactiveModule('app/inner-page.tsx',{
  ...unrelatedAuthImports,
  'next/navigation':{useRouter:()=>({})},
  '../lib/supabase-browser':{getSupabaseBrowserClient:()=>({auth:{resetPasswordForEmail:(email,options)=>{requested.push({email,...options});return new Promise(resolve=>{finish=resolve})}}})},
  '@/components/site-copy-provider':{SiteCopyText:()=>null,useSiteCopyText:()=>''},
 },'AuthPage');
 const view=()=>render({kind:'forgot-password',lang:'ka'});
 const submit=()=>nodes(view(),'form')[0].props.onSubmit({preventDefault(){}});
 const change=value=>nodes(view(),'input')[0].props.onChange({target:{value}});
 const status=()=>nodes(view(),'div').find(node=>node.props.role==='status');
 globalThis.window={location:{origin:'https://tutahealth.ge'}};
 try{
  assert.equal(status().props.className,'sr-only');
  change(' Example@Example.org ');
  const sending=submit();
  assert.equal(status().props.className,'sr-only');
  assert.equal(nodes(view(),'button').at(-1).props.disabled,true);
  assert.deepEqual(requested,[{email:'example@example.org',redirectTo:'https://tutahealth.ge/reset-password'}]);
  finish({error:null}); await sending;
  assert.equal(status().props.className,'auth-notice');
  assert.equal(nodes(status(),'strong')[0].props.children,'აღდგენის მოთხოვნა გაიგზავნა');
  assert.equal(nodes(view(),'button').at(-1).props.children,'ბმულის ხელახლა გაგზავნა');
  change('other@example.org');
  assert.equal(status().props.className,'sr-only');
  const failing=submit();
  finish({error:{status:500,code:'unexpected_failure'}}); await failing;
  assert.equal(status().props.className,'sr-only');
  assert.ok(nodes(view(),'p').find(node=>node.props.role==='alert'));
 }finally{globalThis.window=originalWindow;}
});

test('an email preview cannot redeem the link; continuing in the browser enables the reset form',async()=>{
 const originalWindow=globalThis.window;
 const effects=[],calls=[],replaced=[];
 const token='tuta-test-recovery-hash';
 const render=interactiveModule('app/inner-page.tsx',{
  ...unrelatedAuthImports,
  'next/navigation':{useRouter:()=>({})},
  '../lib/supabase-browser':{getSupabaseBrowserClient:()=>({auth:{verifyOtp:async proof=>{
    calls.push(proof);return {data:{session:{user:{id:'fixture-user'}}},error:null};
  }}})},
  '@/components/site-copy-provider':{SiteCopyText:()=>null,useSiteCopyText:()=>''},
 },'AuthPage',cb=>effects.push(cb));
 globalThis.window={location:{search:'',hash:`#type=recovery&token_hash=${token}&app=1`,pathname:'/reset-password'},history:{state:null,replaceState:(_a,_b,c)=>replaced.push(c)}};
 const view=()=>render({kind:'reset-password',lang:'en'});
 try{
  view(); effects[1](); await Promise.resolve();
  const landing=view();
  assert.deepEqual(calls,[]);
  assert.equal(nodes(landing,'a').find(n=>n.props.children==='Continue in the Tuta app').props.href,`com.tutahealth.app://auth-callback?type=recovery&token_hash=${token}`);
  assert.equal(nodes(landing,'button')[0].props.children,'Continue in the browser');
  nodes(landing,'form')[0].props.onSubmit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[{token_hash:token,type:'recovery'}]);
  assert.deepEqual(replaced,['/reset-password']);
  assert.equal(nodes(view(),'button').at(-1).props.disabled,false);
 }finally{globalThis.window=originalWindow;}
});

test('both web password fields have identical controls and distinct linked labels',()=>{
 const PasswordField=sourceModule('components/password-field.tsx').default;
 const html=renderToStaticMarkup(createElement('form',null,
  createElement(PasswordField,{label:'პაროლი',lang:'ka',value:'',onChange:()=>{}}),
  createElement(PasswordField,{label:'გაიმეორე პაროლი',lang:'ka',value:'',onChange:()=>{}}),
 ));
 assert.equal([...html.matchAll(/class="password-field"/g)].length,2);
 assert.equal([...html.matchAll(/class="password-toggle"/g)].length,2);
 assert.equal([...html.matchAll(/placeholder="••••••••"/g)].length,2);
 assert.equal([...html.matchAll(/type="password"/g)].length,2);
 assert.equal([...html.matchAll(/autoComplete="new-password"/g)].length,2);
 assert.equal([...html.matchAll(/minLength="8"/g)].length,2);
 const ids=[...html.matchAll(/<input id="([^"]+)"/g)].map(match=>match[1]);
 assert.equal(new Set(ids).size,2);
 for(const id of ids){assert.ok(html.includes(`for="${id}"`));assert.ok(html.includes(`aria-controls="${id}"`));}
});

test('web visibility toggle preserves the exact password and never submits or edits it',()=>{
 for(const lang of ['ka','en']){
  const render=interactiveModule('components/password-field.tsx');let edits=0;
  const props={label:lang==='ka'?'პაროლი':'Password',lang,value:' exact password ',onChange:()=>{edits++}};
  let tree=render(props),input=nodes(tree,'input')[0],toggle=nodes(tree,'button')[0];
  assert.equal(input.props.type,'password');assert.equal(toggle.props.type,'button');assert.equal(toggle.props['aria-pressed'],false);
  toggle.props.onClick();tree=render(props);input=nodes(tree,'input')[0];toggle=nodes(tree,'button')[0];
  assert.equal(input.props.type,'text');assert.equal(input.props.value,props.value);assert.equal(toggle.props['aria-pressed'],true);assert.ok(toggle.props['aria-label'].includes(lang==='ka'?'დამალვა':'Hide password'));
  toggle.props.onClick();tree=render(props);assert.equal(nodes(tree,'input')[0].props.type,'password');assert.equal(edits,0);
 }
});

test('visibility is independent for the first and confirmation field',()=>{
 const first=interactiveModule('components/password-field.tsx'),confirmation=interactiveModule('components/password-field.tsx');
 const props={label:'Password',lang:'en',value:'',onChange:()=>{}};
 nodes(first(props),'button')[0].props.onClick();
 assert.equal(nodes(first(props),'input')[0].props.type,'text');
 assert.equal(nodes(confirmation(props),'input')[0].props.type,'password');
});

test('native password controls toggle secure entry without changing content or layout',()=>{
 const styles={};const render=interactiveModule('mobile/src/PasswordInput.tsx',{
  'react-native':{View:'View',TextInput:'TextInput',Pressable:'Pressable',StyleSheet:{create:input=>Object.assign(styles,input)}},
  'react-native-svg':{__esModule:true,default:'svg',Path:'path',Circle:'circle'},
  './ui':{C:{ink:'#1E1B2E',muted:'#6F687D',lav:'#E3D8F1'},s:{input:{minHeight:54}}},
 });
 let edits=0;const props={label:'გაიმეორე პაროლი',ka:true,value:' native password ',onChange:()=>{edits++}};
 let tree=render(props),input=nodes(tree,'TextInput')[0];assert.equal(input.props.secureTextEntry,true);assert.equal(input.props.autoComplete,'new-password');
 const originalStyle=input.props.style;
 nodes(tree,'Pressable')[0].props.onPress();tree=render(props);input=nodes(tree,'TextInput')[0];
 assert.equal(input.props.secureTextEntry,false);assert.equal(input.props.value,props.value);assert.deepEqual(input.props.style,originalStyle);assert.equal(edits,0);
 assert.equal(styles.toggle.width,44);assert.equal(styles.toggle.height,44);
});
