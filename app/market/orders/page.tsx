"use client";
import {Suspense,useEffect,useState} from 'react';
import {useSearchParams} from 'next/navigation';
import BrandMark from '@/components/brand-mark';
import HeaderActions from '@/components/header-actions';
import MarketOrders from '@/components/market-orders';
import {validPaymentOrder} from '@/mobile/src/payment-return.mjs';

function OrdersContent({lang}: {lang:'ka'|'en'}) {
  const params = useSearchParams();
  const order = params.get('order');
  const orderId = order && validPaymentOrder('market', order) ? order : undefined;
  const returned = params.get('payment') === 'returned';
  return <MarketOrders key={`${orderId ?? 'all'}:${returned}`} lang={lang} orderId={orderId} returned={returned}/>;
}

export default function OrdersPage(){const [lang,setLang]=useState<'ka'|'en'>('ka');useEffect(()=>{if(localStorage.getItem('tuta-language')==='en')setLang('en')},[]);return <><header className="inner-header mobile-app-header"><div className="inner-container inner-nav"><a href="/" className="inner-logo"><BrandMark/><strong>{lang==='ka'?'თუთა':'TUTA'}</strong></a><HeaderActions lang={lang} setLang={next=>{setLang(next);localStorage.setItem('tuta-language',next);document.documentElement.lang=next}}/></div></header><main className="inner-container settings-workspace mobile-member-page"><Suspense fallback={<p role="status">{lang==='ka'?'იტვირთება…':'Loading…'}</p>}><OrdersContent lang={lang}/></Suspense></main></>}
