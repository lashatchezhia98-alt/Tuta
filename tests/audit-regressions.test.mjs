import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceModule} from './source-loader.mjs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};

test('community switches to the existing article library without opening any post tools',()=>{
 const slots=[]; let cursor=0,library=true;
 const Library=()=>null;
 const {default:CommunityPage}=sourceModule('app/community/community-page.tsx',{
  react:{useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],value=>{slots[i]=value}]},useEffect(){},useEffectEvent:fn=>fn,useCallback:fn=>fn,useRef:current=>({current})},
  'next/dynamic':()=>Library,
  '@/lib/site-features':{useSiteFeatures:()=>({community:true,library}),useSiteFeaturesStatus:()=> 'ready'},
  '@/lib/use-community-topics':{useCommunityTopics:()=>[]},
  '@/components/site-copy-provider':{SiteCopyText:'copy',useSiteCopyText:()=>''},
  '@/components/header-actions':()=>null,'@/components/brand-mark':()=>null,
 });
 const walk=tree=>!tree?.props?[]:[tree,...[tree.props.children].flat(Infinity).flatMap(walk)];
 const render=()=>{cursor=0;return walk(CommunityPage())};
 const select=(view,label)=>view.find(node=>node.type==='button'&&node.props.children===label);
 let view=render();
 assert.equal(select(view,'პოსტები').props['aria-pressed'],true);
 assert.equal(view.find(node=>node.type===Library),undefined);
 select(view,'სტატიები').props.onClick();
 view=render();
 assert.equal(select(view,'სტატიები').props['aria-pressed'],true);
 assert.equal(view.find(node=>node.type===Library).props.embedded,true);
 assert.ok(view.some(node=>node.props.hidden===true&&node.props.className==='community-posts-panel'));
 select(view,'პოსტები').props.onClick();
 assert.equal(render().find(node=>node.type===Library),undefined);
 library=false;
 assert.equal(select(render(),'სტატიები'),undefined);
});

test('native cart opens with saved items before or without a matching catalog result',()=>{
 const changes=[];
 const cart={rows:[{id:'saved',quantity:1}],ready:true,change:(...args)=>changes.push(args)};
 let resource={loading:true,data:null};
 const ui={C:{},s:{},T:'text',CTA:'cta',Chip:'chip',FieldLabel:'label'};
 const {CartScreen}=sourceModule('mobile/src/MarketScreens.tsx',{
  react:{createContext:()=>({}),useContext:()=>cart,useEffect(){},useState:value=>[value,()=>{}],useRef:value=>({current:value})},
  'react-native':{View:'view',Pressable:'press',TextInput:'input',Image:'image'},
  '@react-native-async-storage/async-storage':{},'expo-location':{},
  './ui':ui,'./api':{},'./open-payment-checkout':{},'./useResource':{useResource:()=>resource},'./ServiceScreens':{ResourceStatus:'status'}
 });
 const nodes=(tree,type)=>!tree||typeof tree!=='object'?[]:[...(tree.type===type?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(node=>nodes(node,type))];
 const render=()=>CartScreen({lang:'en',session:{user:{id:'fixture'}},onNavigate(){},onPaymentReturn(){}});
 const increase=tree=>nodes(tree,'press').find(item=>item.props.accessibilityLabel==='Increase quantity');
 assert.equal(increase(render()).props.disabled,true);
 assert.equal(nodes(render(),'image').length,0);
 resource={loading:false,data:{products:[]}};
 let tree=render();
 assert.equal(increase(tree).props.disabled,true);
 increase(tree).props.onPress();
 nodes(tree,'press').find(item=>item.props.accessibilityLabel===undefined).props.onPress();
 assert.deepEqual(changes,[['saved',-1]]);
 for(const stock of [0,1,2,null]){
  resource={loading:false,data:{products:[{id:'saved',name:'Product',price_tetri:100,stock_quantity:stock,image_url:'legacy.png',image_urls:stock===2?['primary.png']:[]}]}};
  tree=render();
  assert.equal(increase(tree).props.disabled,stock===0||stock===1);
  assert.equal(nodes(tree,'image')[0].props.source.uri,stock===2?'primary.png':'legacy.png');
 }
});
test('native market product can be reduced in place, even after stock runs out',()=>{
 const {changeCart}=sourceModule('mobile/src/market-model.mjs');
 const product={id:'product',name:'Care item',price_tetri:100,stock_quantity:2};
 const cart={rows:[],ready:true,change(id,delta){cart.rows=changeCart(cart.rows,id,delta)}};
 const {MarketScreen,MarketCartDock}=sourceModule('mobile/src/MarketScreens.tsx',{
  react:{createContext:()=>({}),useContext:()=>cart,useState:value=>[value,()=>{}]},
  'react-native':{View:'view',Pressable:'press',ScrollView:'scroll',TextInput:'input',Image:'image'},
  '@react-native-async-storage/async-storage':{},'expo-location':{},
  './ui':{C:{},s:{},T:'text',CTA:'cta',Chip:'chip',FieldLabel:'label'},'./api':{},'./open-payment-checkout':{},
  './useResource':{useResource:()=>({data:{products:[product]}})},'./ServiceScreens':{ResourceStatus:'status'}
 });
 const walk=node=>!node?.props?[]:[node,...[node.props.children].flat(Infinity).flatMap(walk)];
 const render=()=>walk(MarketScreen({lang:'en',onNavigate(){}}));
 const button=label=>render().find(node=>node.props.accessibilityLabel===`${label}: Care item`);
 const add=()=>render().find(node=>node.type==='cta'&&node.props.title==='Add to cart');
 assert.equal(button('Remove from cart'),undefined);
 add().props.onPress();
 button('Increase quantity').props.onPress();
 assert.equal(cart.rows[0].quantity,2);
 assert.equal(button('Increase quantity').props.disabled,true);
 product.stock_quantity=0;
 assert.equal(button('Decrease quantity').props.disabled,false);
 button('Decrease quantity').props.onPress();
 assert.equal(cart.rows[0].quantity,1);
 button('Remove from cart').props.onPress();
 assert.deepEqual(cart.rows,[]);
 assert.equal(MarketCartDock({lang:'en',onOpen(){}}),null);
});
test('cycle settings accepts a cleared number field without saving a zero',async()=>{
 const slots=[],writes=[];let cursor=0;
 const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],value=>{slots[i]=value}]},useRef:()=>({current:null}),useEffect(){}};
 const data={version:1,lang:'en',name:'',cycleLength:28,periods:[{start:'2020-01-01',duration:2}],logs:[]};
 const {ProfileHealthTools}=sourceModule('components/health-workspace.tsx',{
  react,
  '@/lib/site-features':{useSiteFeatures:()=>({period:true})},
  '@/app/use-health-state':{useHealthState:()=>({loaded:true,error:'',session:{user:{id:'fixture'}},data,save:async next=>writes.push(next)})}
 });
 const nodes=(tree,type)=>!tree||typeof tree!=='object'?[]:[...(tree.type===type?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(node=>nodes(node,type))];
 const render=()=>{cursor=0;const section=ProfileHealthTools({lang:'en'});return section.type(section.props)};
 const field=()=>nodes(render(),'input').find(input=>input.props.type==='number');
 const submit=()=>nodes(render(),'form')[0].props.onSubmit({preventDefault(){}});
 assert.equal(field().props.value,28);
 field().props.onChange({target:{value:''}});
 assert.equal(field().props.value,'');
 submit();await tick();assert.equal(writes.length,0);
 field().props.onChange({target:{value:'30'}});
 submit();await tick();
 assert.equal(writes.length,1);
 assert.equal(writes[0].cycleLength,30);
 assert.deepEqual(writes[0].periods,data.periods);
});

test('web calendar uses one grid, previews multiple months, and edits a saved period from history',async()=>{
 const slots=[],writes=[];let cursor=0;
 const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}]},useRef:()=>({current:null}),useEffect(){}};
 const cycle=sourceModule('mobile/src/cycle.mjs');
 const {PeriodCalendar}=sourceModule('components/health-workspace.tsx',{
  react,
  '@/lib/site-features':{useSiteFeatures:()=>({dailyLog:true,insights:true})},
  '../mobile/src/cycle.mjs':{...cycle,periodCalendarModel:data=>cycle.periodCalendarModel(data,'2026-11-20')}
 });
 let data={version:1,lang:'en',name:'',cycleLength:28,periods:[{start:'2026-09-07',duration:3}],logs:[{date:'2026-11-20',flow:'none'}]};
 const nodes=(tree,test)=>!tree||typeof tree!=='object'?[]:[...(test(tree)?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(node=>nodes(node,test))];
 const render=()=>{cursor=0;return PeriodCalendar({data,lang:'en',save:async next=>{writes.push(next);data=next}})};
 const buttons=()=>nodes(render(),node=>node.type==='button');
 const click=label=>buttons().find(b=>b.props['aria-label']===label||b.props.children===label).props.onClick();
 const day=date=>buttons().find(b=>b.props['aria-label']?.startsWith(date));
 assert.match(day('2026-11-20').props['aria-label'],/Journal entry, Today/);
 assert.equal(nodes(render(),node=>node.props?.className==='period-grid').length,1);
 const summary=nodes(render(),node=>node.type?.name==='CycleOverview')[0];
 summary.props.onMark();
 day('2026-11-10').props.onClick();
 day('2026-11-12').props.onClick();
 click('Previous month');
 day('2026-10-10').props.onClick();
 day('2026-10-13').props.onClick();
 assert.match(day('2026-10-12').props['aria-label'],/Selected, not yet saved/);
 assert.equal(nodes(render(),node=>node.type==='h3'&&node.props.children==='This is what will be saved').length,1);
 click('Save');await tick();
 assert.deepEqual(writes[0].periods,[{start:'2026-09-07',duration:3},{start:'2026-10-10',duration:4},{start:'2026-11-10',duration:3}]);
 assert.deepEqual(writes[0].logs,[{date:'2026-11-20',flow:'none'}]);
 buttons().find(b=>b.props.className==='history-entry').props.onClick();
 assert.match(day('2026-11-12').props['aria-label'],/Recorded period, Selected, not yet saved/);
 day('2026-11-12').props.onClick();
 click('Save');await tick();
 assert.deepEqual(writes[1].periods,[{start:'2026-09-07',duration:3},{start:'2026-10-10',duration:4},{start:'2026-11-10',duration:2}]);
});
test('native calendar keeps month selections and the preview when saving fails',async()=>{
 const slots=[],writes=[];let cursor=0;
 const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}]},useRef(initial){const i=cursor++;return slots[i]??={current:initial}}};
 const cycle=sourceModule('mobile/src/cycle.mjs');
 const {PeriodWorkspace}=sourceModule('mobile/src/PeriodWorkspace.tsx',{
  react,'react-native':{View:'view',Pressable:'press'},
  './ui':{C:{},s:{},T:'text',CTA:'cta'},'./CycleSupport':{CycleEducation:'education'},
  './PeriodDaysPicker':{PeriodDaysPicker:'picker',CalendarKeyMark:'mark'},
  './useJourneyEnabled':{useAppFeatures:()=>({features:{dailyLog:true,insights:true}})},
  './cycle.mjs':{...cycle,periodCalendarModel:data=>cycle.periodCalendarModel(data,'2026-11-20')}
 });
 let data={version:1,lang:'en',name:'',cycleLength:28,periods:[],logs:[]},fail=true;
 const nodes=(tree,type)=>!tree||typeof tree!=='object'?[]:[...(tree.type===type?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(node=>nodes(node,type))];
 const render=()=>{cursor=0;return PeriodWorkspace({data,initialDate:'2026-11-20',summary:true,scrollToCalendar(){},save:async next=>{writes.push(next);if(fail)return false;data=next;return true}})};
 const picker=()=>nodes(render(),'picker')[0].props;
 const click=title=>nodes(render(),'cta').find(item=>item.props.title===title).props.onPress();
 click('Log last period');
 click('Later');
 assert.equal(picker().days,undefined);
 click('Log last period');
 picker().onPressDay('2026-11-10');
 picker().onPressDay('2026-11-12');
 picker().setMonth(new Date(2026,9,1));
 picker().onPressDay('2026-10-02');
 picker().onPressDay('2026-10-05');
 assert.equal(nodes(render(),'picker').length,1);
 assert.ok(nodes(render(),'text').some(item=>item.props.children==='This is what will be saved'));
 click('Save');await tick();
 assert.equal(picker().days.length,7);
 assert.ok(nodes(render(),'text').some(item=>String(item.props.children).includes('Your selection is preserved')));
 fail=false;
 click('Save');await tick();
 assert.equal(picker().days,undefined);
 assert.deepEqual(writes[0],writes[1]);
 assert.deepEqual(data.periods,[{start:'2026-10-02',duration:4},{start:'2026-11-10',duration:3}]);
 assert.ok(nodes(render(),'text').some(item=>item.props.children==='Period entries saved.'));
});
test('private sharing and pregnancy forms remount on account changes, not token refreshes',()=>{
 for(const file of ['partner-workspace','pregnancy-workspace']){
  let id='A',token='A1';
  const Component=sourceModule(`components/${file}.tsx`,{'@/app/use-health-state':{useHealthState:()=>({session:id?{user:{id},access_token:token}:null})}}).default;
  const render=()=>Component({lang:'en'});
  const first=render();assert.equal(first.key,'A');token='A2';assert.equal(render().key,first.key);
  id='B';assert.equal(render().key,'B');id=null;assert.equal(render().key,'guest');
 }
});
test('late consultation actions cannot restore an old account conversation or draft',async()=>{
 const slots=[],effects=[];let cursor=0,authCallback,user='A';const request=deferred(),oldFetch=globalThis.fetch;
 const react={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}]},useRef(initial){return slots[cursor++]??={current:initial}},useCallback(fn){cursor++;return fn},useEffect(fn){cursor++;effects.push(fn)},useSyncExternalStore:()=>false};
 const client={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:user}}}),onAuthStateChange(cb){authCallback=cb;return {data:{subscription:{unsubscribe(){}}}}}}};
 globalThis.fetch=async(_url,options)=>options.method==='POST'?request.promise:{ok:true,json:async()=>({userId:user,doctors:[],slots:[],threads:[],bookings:[],premium:true})};
 const Component=sourceModule('components/care-workspace.tsx',{react,'@/lib/supabase-browser':{getSupabaseBrowserClient:()=>client},'@/lib/site-features':{useSiteFeatures:()=>({doctorConsultation:true})}}).default;
 const render=()=>{cursor=0;effects.length=0;return Component({lang:'en'})};
 const nodes=(tree,type)=>!tree||typeof tree!=='object'?[]:[...(tree.type===type?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(node=>nodes(node,type))];
 let cleanups=[];
 try{
  render();cleanups=effects.map(effect=>effect());slots[0]={userId:'A',doctors:[{user_id:'doctor',verified_doctors:{first_name:'Test',last_name:'Doctor'}}],slots:[],threads:[],bookings:[],premium:true};slots[4]='private A draft';
  nodes(render(),'button').find(b=>b.props.children?.props?.id==='care.startChat').props.onClick();await tick();user='B';authCallback('SIGNED_IN',{user:{id:'B'}});assert.equal(slots[4],'');request.resolve({ok:true,json:async()=>({thread:{id:'A-private-thread'}})});await tick();assert.equal(slots[3],'');assert.equal(slots[7],'');
 }finally{for(const cleanup of cleanups)cleanup?.();globalThis.fetch=oldFetch}
});
test('patient and doctor web chats dock their composer above a shrunken viewport',()=>{
 const savedWindow=globalThis.window,savedDocument=globalThis.document;
 const viewport={height:840,offsetTop:0,scale:1,addEventListener(name,fn){this[name]=fn},removeEventListener(name){delete this[name]}};
 globalThis.window={visualViewport:viewport};
 globalThis.document={documentElement:{clientHeight:840},activeElement:{}};
 try{
  for(const doctorWorkspace of [false,true]){
   const data={userId:doctorWorkspace?'doctor':'patient',doctors:[],slots:[],threads:[{id:'test',doctor_id:'doctor',patient_id:'patient',patient_label:'Test'}],bookings:[],premium:!doctorWorkspace,isDoctor:doctorWorkspace};
   let state=0;
   const effects=[];
   const values=[data,[], '', 'test','draft',false,false,''];
   const react={useState(value){return [values[state++]??value,()=>{}]},useRef(value){return {current:value}},useEffect(fn){effects.push(fn)},useCallback(fn){return fn},useSyncExternalStore:()=>false};
   const Component=sourceModule('components/care-workspace.tsx',{react,'@/mobile/src/useChatMessages':{useChatMessages:()=>({messages:[]}),useChatReceipts(){}},'@/lib/site-features':{useSiteFeatures:()=>({doctorConsultation:true})}}).default;
   const find=(node)=>!node||typeof node!=='object'?null:node.props?.className?.includes('care-chat-composer')?node:[node.props?.children].flat(Infinity).map(find).find(Boolean);
   const form=find(Component({lang:'en',doctorWorkspace}));
   assert.ok(form);
   let docked=false,inset;
   form.props.ref.current={contains:()=>true,toggleAttribute(_name,value){docked=value},style:{setProperty(_name,value){inset=value},removeProperty(){inset=undefined}}};
   const cleanup=effects[0]();
   viewport.height=530;viewport.offsetTop=30;viewport.resize();
   assert.equal(docked,true);assert.equal(inset,'280px');
   viewport.height=840;viewport.offsetTop=0;viewport.resize();
   assert.equal(docked,false);assert.equal(inset,undefined);
   cleanup();
  }
 }finally{globalThis.window=savedWindow;globalThis.document=savedDocument}
});
function hookHarness({readDelay=false}={}){
 const slots=[],effects=[];let cursor=0,authCallback,currentUser='A',pendingWrite;
 const payload=id=>({version:1,lang:'ka',name:id,cycleLength:28,periods:[],logs:[]});
 const delayedRead=deferred();
 const react={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}]},
  useRef(initial){const i=cursor++;return slots[i]??=( {current:initial})},
  useCallback(fn,deps){const i=cursor++;if(!slots[i]||deps.some((v,k)=>!Object.is(v,slots[i].deps[k])))slots[i]={fn,deps};return slots[i].fn},
  useEffect(fn,deps){const i=cursor++;if(!slots[i]||deps.some((v,k)=>!Object.is(v,slots[i].deps[k]))){const previous=slots[i];slots[i]={deps,cleanup:previous?.cleanup};effects.push(()=>{previous?.cleanup?.();slots[i].cleanup=fn()})}},
 };
 const session=id=>id?{user:{id},access_token:`token-${id}`}:null;
 const client={auth:{getSession:async()=>({data:{session:session(currentUser)}}),onAuthStateChange(cb){authCallback=cb;return {data:{subscription:{unsubscribe(){}}}}}},from(){let id,write=false;const chain={select(){return chain},eq(_key,value){if(_key==='user_id')id=value;return chain},insert(){write=true;return chain},update(){write=true;return chain},maybeSingle(){return chain},single(){return chain},then(resolve){if(write){pendingWrite=deferred();return pendingWrite.promise.then(resolve)}if(readDelay&&id==='A')return delayedRead.promise.then(resolve);return Promise.resolve({data:{payload:payload(id),revision:1},error:null}).then(resolve)}};return chain},channel(){const chain={on(){return chain},subscribe(){return chain}};return chain},removeChannel(){}};
 const savedWindow=globalThis.window,savedStorage=globalThis.localStorage;
 globalThis.window={addEventListener(){},removeEventListener(){}};globalThis.localStorage={getItem(){return null},removeItem(){}};
 const {useHealthState}=sourceModule('app/use-health-state.ts',{react,'../lib/supabase-browser':{getSupabaseBrowserClient:()=>client}});
 const render=()=>{cursor=0;const value=useHealthState();effects.splice(0).forEach(fn=>fn());return value};
 return {render,payload,async init(){render();await tick();render();await tick();return render()},change(id){currentUser=id;authCallback('SIGNED_IN',session(id))},finishWrite(){pendingWrite.resolve({data:{revision:2},error:null})},finishRead(){delayedRead.resolve({data:{payload:payload('A'),revision:1},error:null})},restore(){globalThis.window=savedWindow;globalThis.localStorage=savedStorage}};
}
test('late health save cannot replace records after account A → B',async()=>{
 const h=hookHarness();try{let state=await h.init();assert.equal(state.data.name,'A');const saving=state.save({...state.data,name:'A changed'});h.change('B');h.render();await tick();state=h.render();assert.equal(state.data.name,'B');h.finishWrite();await assert.rejects(saving,/Account changed/);assert.equal(h.render().data.name,'B')}finally{h.restore()}
});
test('health generation rejects an old save after A → B → A and signout clears records',async()=>{
 const h=hookHarness();try{let state=await h.init();const saving=state.save({...state.data,name:'stale'});h.change('B');h.render();await tick();h.change('A');h.render();await tick();h.finishWrite();await assert.rejects(saving,/Account changed/);assert.notEqual(h.render().data.name,'stale');h.change(null);state=h.render();assert.equal(state.session,null);assert.equal(state.data.name,'');assert.deepEqual(state.data.logs,[])}finally{h.restore()}
});
test('late health read cannot overwrite a different account',async()=>{
 const h=hookHarness({readDelay:true});try{await h.init();h.change('B');h.render();await tick();assert.equal(h.render().data.name,'B');h.finishRead();await tick();assert.equal(h.render().data.name,'B')}finally{h.restore()}
});

test('admin logout uses a 303 GET redirect, not a repost to the login page',()=>{
 const route=sourceModule('app/api/admin/logout/route.ts');const response=route.POST(new Request('https://tutahealth.ge/api/admin/logout',{method:'POST'}));assert.equal(response.status,303);assert.equal(response.headers.get('location'),'https://tutahealth.ge/admin/login');assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
});
test('payment browser returns support GET and POST without trusting submitted payment status',()=>{
 const route=sourceModule('app/api/payments/flitt/return/route.ts');
 for(const method of ['GET','POST']){
  const response=route[method](new Request('https://tutahealth.ge/api/payments/flitt/return?type=market&order=tuta-market-12345678-1234-4234-8234-123456789abc',{method,...(method==='POST'?{body:'order_status=approved'}:{})}));
  assert.equal(response.status,303);const url=new URL(response.headers.get('location'));assert.equal(url.pathname,'/market/orders');assert.equal(url.searchParams.get('payment'),'returned');assert.equal(url.searchParams.get('order_status'),null);
 }
 assert.equal(new URL(route.GET(new Request('https://tutahealth.ge/api/payments/flitt/return?type=https://evil.test')).headers.get('location')).pathname,'/premium');
});
test('care cancellation rejects an unrelated account before any update',async()=>{
 let updates=0;const chain={select(){return chain},eq(){return chain},update(){updates++;return chain},maybeSingle:async()=>({data:{patient_id:'other',consultation_slots:{doctor_id:'doctor'}},error:null})};
 const route=sourceModule('app/api/care/route.ts',{'@/lib/platform-server':{ApiError,checked,failure,result,requireUser:async()=>({user:{id:'unrelated',user_metadata:{}},db:{from:()=>chain}})}});
 const response=await route.POST(new Request('https://tutahealth.ge/api/care',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'12345678-1234-4234-8234-123456789abc',action:'cancel'})}));assert.equal(response.status,404);assert.equal(updates,0);
});
test('login return destination is local and limited to customer pages',()=>{
 const {authDestination}=sourceModule('lib/auth-destination.ts');
 assert.equal(authDestination('?next=%2Fmarket%2Forders%3Forder%3Dx'),'/market/orders?order=x');
 for(const next of ['https://evil.test','//evil.test','/admin','/api/admin','javascript:alert(1)'])assert.equal(authDestination('?next='+encodeURIComponent(next)),'/app/dashboard');
});
test('fulfillment cannot mark unpaid orders shipped or modify completed deliveries',()=>{
 const {canFulfill}=sourceModule('lib/market-orders.ts');
 assert.equal(canFulfill('new','packing','approved'),true);assert.equal(canFulfill('packing','shipped','approved'),true);assert.equal(canFulfill('shipped','delivered','approved'),true);
 for(const [from,to,payment] of [['new','shipped','approved'],['new','packing','pending'],['packing','shipped','declined'],['delivered','new','approved'],['shipped','cancelled','approved']])assert.equal(canFulfill(from,to,payment),false);
 assert.equal(canFulfill('new','cancelled','pending'),true);
});

class ApiError extends Error{constructor(status,message){super(message);this.status=status}}
const result=(data,status=200)=>Response.json(data,{status});
const failure=e=>result({error:e.message},e instanceof ApiError?e.status:503);
const checked=response=>{if(response.error)throw new ApiError(503,'Database unavailable');return response.data};
test('market cart starts without a fabricated pin, clamps plus buttons to 20 and stores no address',()=>{
 const state=[],effects=[];let cursor=0;const storage=[],previous=globalThis.localStorage,previousWindow=globalThis.window;
 globalThis.localStorage={getItem:()=>storage.at(-1)??null,setItem:(_key,value)=>storage.push(value)};
 globalThis.window=Object.assign(new EventTarget(),{setTimeout:()=>0,clearTimeout(){}});
 const react={useEffect(fn){effects.push(fn)},useRef(initial){return state[cursor++]??={current:initial}},useMemo:fn=>fn(),useState(initial){const i=cursor++;if(!(i in state))state[i]=initial;return [state[i],value=>{state[i]=typeof value==='function'?value(state[i]):value}]}};
 const Component=sourceModule('components/marketplace.tsx',{react,'@/components/site-copy-provider':{useSiteCopyText:()=>'Add to cart'},'@/lib/use-web-account-cart':{useWebAccountCart:()=>({rows:[],revision:1,working:false,problem:""})}}).default;
 const nodes=(tree,type)=>!tree||typeof tree!=='object'?[]:[...(tree.type===type?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(node=>nodes(node,type))];
 const render=()=>{cursor=0;effects.length=0;return Component({lang:'en'})};
 try{
  render();assert.equal(state[6],null);
  state[0]=[{id:'product',name:'Care item',description:'Test',category:'period-care',price_tetri:100}];state[1]=false;
  const button=label=>nodes(render(),'button').find(b=>b.props['aria-label']===label);
  const add=button('Add to cart: Care item');const unsubscribe=effects[1]();
  try{
   add.props.onClick();
   for(let i=0;i<25;i++)button('Increase quantity: Care item').props.onClick();
   assert.equal(state[3][0].quantity,20);
   assert.equal(button('Increase quantity: Care item').props.disabled,true);
   assert.deepEqual(JSON.parse(storage.at(-1)),{rows:[{id:'product',quantity:20}],pending:[]});
   state[0][0].stock_quantity=0;
   for(let i=0;i<19;i++)button('Decrease quantity: Care item').props.onClick();
   assert.equal(state[3][0].quantity,1);
   assert.equal(button('Remove from cart: Care item').props.disabled,false);
   button('Remove from cart: Care item').props.onClick();
   assert.deepEqual(JSON.parse(storage.at(-1)),{rows:[],pending:[]});
   assert.equal(button('Out of stock').props.disabled,true);
   assert.ok(!storage.join('').includes('recipient'));
  }finally{unsubscribe()}
 }finally{globalThis.localStorage=previous;globalThis.window=previousWindow}
});
test('market API rejects duplicated lines exceeding 20 before fetching products or creating an order',async()=>{
 const boundary={ApiError,checked,failure,result,requireUser:async()=>({user:{id:'owner'}}),requireFeature:async()=>{}};
 const route=sourceModule('app/api/market/checkout/route.ts',{'@/lib/platform-server':boundary,'@/lib/flitt':{bearerToken:()=> 'test-token',flittEnvironment:()=>({admin:{from(){throw Error('Must not access orders')}}})}});
 const response=await route.POST(new Request('https://tutahealth.ge/api/market/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({recipientName:'Test',address:'Test address',items:[{productId:'12345678-1234-4234-8234-123456789abc',quantity:15},{productId:'12345678-1234-4234-8234-123456789abc',quantity:15}]})}));assert.equal(response.status,400);
});
test('customer orders always filter by verified owner, including a requested order ID',async()=>{
 const filters=[];const chain={select(){return chain},eq(...args){filters.push(args);return chain},order(){return chain},range:async()=>({data:[],error:null})};
 const route=sourceModule('app/api/market/orders/route.ts',{'@/lib/platform-server':{ApiError,checked,failure,result,requireUser:async()=>({user:{id:'owner'},db:{from:()=>chain}})}});
 const response=await route.GET(new Request('https://tutahealth.ge/api/market/orders?order=tuta-market-12345678-1234-4234-8234-123456789abc'));assert.equal(response.status,200);assert.deepEqual(filters[0],['user_id','owner']);assert.equal(filters[1][0],'order_id');
 assert.equal((await route.GET(new Request('https://tutahealth.ge/api/market/orders?page=-1'))).status,400);
});
test('order APIs reject unauthenticated access before reading or mutating orders',async()=>{
 const boundary={ApiError,checked,failure,result,requireUser:async()=>{throw new ApiError(401,'Sign in')},requireAdmin:async()=>{throw new ApiError(401,'Sign in')}};
 const user=sourceModule('app/api/market/orders/route.ts',{'@/lib/platform-server':boundary}),admin=sourceModule('app/api/admin/market/orders/route.ts',{'@/lib/platform-server':boundary});
 assert.equal((await user.GET(new Request('https://tutahealth.ge/api/market/orders'))).status,401);assert.equal((await admin.GET(new Request('https://tutahealth.ge/api/admin/market/orders'))).status,401);assert.equal((await admin.PATCH(new Request('https://tutahealth.ge/api/admin/market/orders',{method:'PATCH'}))).status,401);
});
test('existing care cancellations and partner consent revocation bypass sales feature gates, not ownership',async()=>{
 for(const file of ['care','partners']){
  let gated=0;const chain={select(){return chain},eq(){return chain},is(){return chain},update(){return chain},maybeSingle:async()=>({data:file==='care'?{id:'12345678-1234-4234-8234-123456789abc',patient_id:'owner',consultation_slots:{doctor_id:'doctor'}}:{id:'12345678-1234-4234-8234-123456789abc'},error:null})};
  const boundary={ApiError,checked,failure,result,requireUser:async()=>({user:{id:'owner',user_metadata:{}},db:{from:()=>chain}}),requireFeature:async()=>{gated++;throw new ApiError(403,'Disabled')}};
  const route=sourceModule(`app/api/${file}/route.ts`,{'@/lib/platform-server':boundary});
  const response=await route.POST(new Request(`https://tutahealth.ge/api/${file}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'12345678-1234-4234-8234-123456789abc',action:file==='care'?'cancel':'revoke'})}));assert.equal(response.status,200);assert.equal(gated,0);
 }
});
test('concurrent feature edits retry the failed compare-and-swap without losing another setting',async()=>{
 const old={url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SECRET_KEY};process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.test';process.env.SUPABASE_SECRET_KEY='test-only';
 let stored={period:true,library:true},firstReads=0;const barrier=deferred();
 const db={from(){let operation='read',payload,expected;const chain={select(){return chain},eq(){return chain},filter(_field,_op,value){expected=JSON.parse(value);return chain},update(value){operation='write';payload=value.features;return chain},async maybeSingle(){if(operation==='read'){const snapshot=structuredClone(stored);if(firstReads++<2){if(firstReads===2)barrier.resolve();await barrier.promise}return {data:{features:snapshot},error:null}}if(JSON.stringify(stored)!==JSON.stringify(expected))return {data:null,error:null};stored=payload;return {data:{features:stored},error:null}}};return chain}};
 try{
  const route=sourceModule('app/api/site-features/route.ts',{'@supabase/supabase-js':{createClient:()=>db},'@/lib/platform-server':{getAdminIdentity:async()=>({role:'owner',access:'owner'})}});
  const request=id=>new Request('https://tutahealth.ge/api/site-features',{method:'PUT',headers:{'Content-Type':'application/json',Origin:'https://tutahealth.ge'},body:JSON.stringify({id,enabled:false})});
  const responses=await Promise.all([route.PUT(request('period')),route.PUT(request('library'))]);assert.deepEqual(responses.map(r=>r.status),[200,200]);assert.equal(stored.period,false);assert.equal(stored.library,false);
 }finally{for(const [key,value]of [['NEXT_PUBLIC_SUPABASE_URL',old.url],['SUPABASE_SECRET_KEY',old.key]])if(value===undefined)delete process.env[key];else process.env[key]=value}
});
test('server feature snapshots stay stable after client settings change (no hydration mismatch)',async()=>{
 const previousWindow=globalThis.window,previousFetch=globalThis.fetch;
 globalThis.window={dispatchEvent(){}};globalThis.fetch=async()=>Response.json({features:{period:true}});
 try{
  const store=sourceModule('lib/site-features.ts');await store.setSiteFeature('period',true);
  function Probe(){return createElement('p',null,String(store.useSiteFeatures().period)+':'+store.useSiteFeaturesStatus())}
  assert.equal(renderToStaticMarkup(createElement(Probe)),'<p>false:loading</p>');
 }finally{globalThis.window=previousWindow;globalThis.fetch=previousFetch}
});
