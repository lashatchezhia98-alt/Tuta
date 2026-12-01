"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import type {Session} from "@supabase/supabase-js";
import {getSupabaseBrowserClient} from "../lib/supabase-browser";

import { validHealthData as valid, type HealthData } from "../lib/health-data";
export type { HealthData } from "../lib/health-data";
const empty:HealthData={version:1,lang:"ka",name:"",cycleLength:28,periods:[],logs:[]};
function legacyData():HealthData|null{try{const settings=JSON.parse(localStorage.getItem("tuta-cycle-settings")||"null");const history=JSON.parse(localStorage.getItem("tuta-cycle-history")||"[]");const oldLogs=JSON.parse(localStorage.getItem("tuta-daily-logs")||"[]");const periods=new Map<string,{start:string;duration:number}>();for(const entry of [...(Array.isArray(history)?history:[]),settings].filter(Boolean)){if(/^\d{4}-\d{2}-\d{2}$/.test(entry.startDate))periods.set(entry.startDate,{start:entry.startDate,duration:Math.min(10,Math.max(1,Number(entry.periodDuration)||5))})}const logs=(Array.isArray(oldLogs)?oldLogs:[]).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x.date)).map(x=>({date:x.date,mood:String(x.mood||"calm"),energy:Math.min(5,Math.max(1,Number(x.energy)||3)),pain:Math.min(5,Math.max(1,Number(x.pain)||1)),flow:String(x.flow||"light"),symptoms:[],notes:""}));if(!periods.size&&!logs.length)return null;return{...empty,cycleLength:Math.min(45,Math.max(21,Number(settings?.cycleLength)||28)),periods:[...periods.values()].sort((a,b)=>a.start.localeCompare(b.start)),logs}}catch{return null}}

export function useHealthState(){
 const [session,setSession]=useState<Session|null>(null),[data,setData]=useState<HealthData>(empty),[loaded,setLoaded]=useState(false),[error,setError]=useState(""),[legacy,setLegacy]=useState<HealthData|null>(null);
 const revision=useRef<number|null>(null),saving=useRef(false),userRef=useRef<string|null>(null);
 const generation=useRef(0),readSequence=useRef(0),saveToken=useRef<object|null>(null),authSeen=useRef(false);
 const refresh=useCallback(async(userId:string)=>{const epoch=generation.current,sequence=++readSequence.current;const client=getSupabaseBrowserClient();const {data:row,error}=await client.from("health_state").select("payload,revision").eq("user_id",userId).maybeSingle();if(userRef.current!==userId||generation.current!==epoch||readSequence.current!==sequence)return;if(error)throw error;if(row){if(!valid(row.payload))throw new Error("Invalid data");setData(row.payload);revision.current=Number(row.revision)}else{setData(empty);revision.current=null}setError("")},[]);
 useEffect(()=>{let active=true;const accept=(next:Session|null)=>{if(!active)return;const id=next?.user.id??null;if(userRef.current!==id){generation.current++;readSequence.current++;userRef.current=id;revision.current=null;saveToken.current=null;saving.current=false;setData(empty);setLegacy(null);setError("");setLoaded(!id)}setSession(next)};try{const client=getSupabaseBrowserClient();void client.auth.getSession().then(({data:{session}})=>{if(!authSeen.current)accept(session)}).catch(()=>{if(active)setError("Could not check account")});const {data:{subscription}}=client.auth.onAuthStateChange((_event,next)=>{authSeen.current=true;accept(next)});return()=>{active=false;generation.current++;subscription.unsubscribe()}}catch{queueMicrotask(()=>{if(active){setError("Account service is not configured");setLoaded(true)}});return()=>{active=false;generation.current++}}},[]);
 useEffect(()=>{
   const userId=session?.user.id;
   if(!userId){userRef.current=null;revision.current=null;setData(empty);setLoaded(true);setLegacy(null);return}
   userRef.current=userId;
   let active=true;
   setLoaded(false);
   setError("");
   void refresh(userId).then(()=>{if(active)setLegacy(legacyData())}).catch(()=>{if(active)setError("Could not load your records")}).finally(()=>{if(active)setLoaded(true)});
   const sync=()=>{if(active&&!saving.current)void refresh(userId).catch(()=>{})};
   const client=getSupabaseBrowserClient();
   const channel=client.channel(`health-state-${userId}`)
     .on("postgres_changes",{event:"*",schema:"public",table:"health_state",filter:`user_id=eq.${userId}`},sync)
     .subscribe(status=>{if(status==="SUBSCRIBED")sync()});
   window.addEventListener("focus",sync);
   window.addEventListener("online",sync);
   return()=>{active=false;window.removeEventListener("focus",sync);window.removeEventListener("online",sync);void client.removeChannel(channel)};
 },[session?.user.id,refresh]);
 const save=async(next:HealthData)=>{
   const userId=session?.user.id,epoch=generation.current;
   if(!userId||userRef.current!==userId||!loaded||error)throw new Error("Account records are not ready");
   if(!valid(next))throw new Error("Invalid health data");
   if(saving.current)throw new Error("Save already in progress");
   const token={};saveToken.current=token;saving.current=true;readSequence.current++;
   try{
     const client=getSupabaseBrowserClient();
     let row;
     if(revision.current===null){
       const result=await client.from("health_state").insert({user_id:userId,payload:next,revision:1}).select("revision").single();
       // Treat two competing first saves like any other revision conflict.
       if(result.error&&result.error.code!=="23505")throw result.error;
       row=result.data;
     }else{
       const result=await client.from("health_state").update({payload:next,revision:revision.current+1,updated_at:new Date().toISOString()}).eq("user_id",userId).eq("revision",revision.current).select("revision").maybeSingle();
       if(result.error)throw result.error;
       row=result.data;
     }
     if(userRef.current!==userId||generation.current!==epoch)throw new Error("Account changed during save");
     if(!row){
       await refresh(userId);
       throw new Error("ჩანაწერი სხვა მოწყობილობაზე შეიცვალა. გადაამოწმე განახლებული მონაცემები და სცადე ხელახლა. / Records changed on another device. Review the latest entries and retry.");
     }
     readSequence.current++;revision.current=Number(row.revision);setData(next);setError("");
   }finally{if(saveToken.current===token){saving.current=false;saveToken.current=null}}
 };
 const importLegacy=async()=>{if(!legacy)return;const periods=new Map(data.periods.map(p=>[p.start,p]));legacy.periods.forEach(p=>{if(!periods.has(p.start))periods.set(p.start,p)});const logs=new Map(data.logs.map(l=>[l.date,l]));legacy.logs.forEach(l=>{if(!logs.has(l.date))logs.set(l.date,l)});await save({...data,cycleLength:data.periods.length?data.cycleLength:legacy.cycleLength,periods:[...periods.values()].sort((a,b)=>a.start.localeCompare(b.start)),logs:[...logs.values()].sort((a,b)=>a.date.localeCompare(b.date))});["tuta-cycle-settings","tuta-cycle-history","tuta-daily-logs"].forEach(key=>localStorage.removeItem(key));setLegacy(null)};
 return {session,data,loaded:loaded&&(!session||userRef.current===session.user.id),error,legacy,save,importLegacy};
}
