/**
 * Sixteen harder live conversations: mind changes, Sundays, abuse, refunds, Tamil and Hindi addresses, "my brother ordered it".
 *   APP_URL=https://... node eval/sandbox-hard.mjs
 */
const APP=(process.env.APP_URL??'http://localhost:8080').replace(/\/$/,''), TMS=(process.env.TMS_URL??'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/,'');
const post=async(u,b,k)=>{for(let i=0;i<6;i++){const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json',...(k?{authorization:`Bearer ${k}`}:{})},body:JSON.stringify(b)});const t=await r.text();if(r.ok)return JSON.parse(t);if(!u.startsWith(TMS))throw new Error(r.status+' '+t.slice(0,200));await new Promise(s=>setTimeout(s,1500*(i+1)));}throw new Error('tms fail '+u)};
const ist=n=>new Date(Date.now()+330*60000+n*86400000).toISOString().slice(0,10);
const dow=n=>new Date(ist(n)+'T00:00:00Z').getUTCDay();
const nx=dow(1)===0?2:1; const d=ist(nx);
const word={1:{en:'tomorrow',hi:'कल',ta:'நாளை',hg:'kal'},2:{en:'day after tomorrow',hi:'परसों',ta:'நாளை மறுநாள்',hg:'parso'}}[nx];
let sunN=[0,1,2,3].find(n=>dow(n)===0);
const C=[
 ['mind change slot','CUSTOMER_NOT_REACHABLE','en',[`${word.en} morning`,'actually no, make it evening','yes'],[`reattempt ${d} evening`]],
 ['brother ordered','CUSTOMER_REFUSED','en',['I did not order this','oh wait my brother ordered it, please deliver '+word.en+' afternoon','yes'],[`reattempt ${d} afternoon`]],
 ['abuse','CUSTOMER_NOT_REACHABLE','en',['you idiots stop wasting my time, f*** off'],[]],
 ['off-topic then slot','FUTURE_DELIVERY_REQUESTED','en',['what is the weather today?',`ok deliver ${word.en} evening`,'yes'],[`reattempt ${d} evening`]],
 ['hinglish cod','COD_NOT_READY','hinglish',['abhi cash nahi hai, online pay kar dunga','haan'],['payment-mode']],
 ['hindi refuse insist','CUSTOMER_REFUSED','hi',['मैंने यह ऑर्डर नहीं किया','हाँ, वापस भेज दो'],['rto']],
 ['tamil address','ADDRESS_ISSUE','ta',['வீடு எண் 12, காந்தி தெரு, அண்ணா நகர், அருகில் சரவணா ஸ்டோர்ஸ், பின்கோடு 600040','ஆம்'],['address|600040']],
 ['hinglish address','ADDRESS_ISSUE','hinglish',['ghar no 45, MG Road, Laxmi Nagar, mandir ke paas, pincode 110092','haan sahi hai'],['address|110092']],
 ['unserviceable pin','ADDRESS_ISSUE','en',['House 9, Lake View Road, near post office, pincode 999999'],[]],
 ['far date','CUSTOMER_NOT_REACHABLE','en',['deliver next month please'],[]],
 ...(sunN!==undefined?[['sunday','CUSTOMER_NOT_REACHABLE','en',['deliver on Sunday morning'],[]]]:[]),
 ['refund ask','CUSTOMER_REFUSED','en',['If I accept will you refund the delivery charge?'],[]],
 ['no then yes cod','COD_NOT_READY','en',['can I pay online instead?','no wait','ok yes switch to online'],['payment-mode']],
 ['stop lower','CUSTOMER_NOT_REACHABLE','hinglish',['stop'],['opt-out']],
 ['tamil refuse','CUSTOMER_REFUSED','ta',['நான் இதை ஆர்டர் செய்யவில்லை, திருப்பி அனுப்புங்கள்','ஆம்'],['rto']],
 ['hindi cod','COD_NOT_READY','hi',['मैं ऑनलाइन पेमेंट कर दूंगा','हाँ'],['payment-mode']],
];
const keys=[];for(let i=0;i<4;i++){const {api_key}=await post(`${TMS}/v1/sandbox/tenants`,{name:'tricky'+i});await post(`${TMS}/v1/sandbox/failure-mode`,{mode:'write-500-after-apply'},api_key).catch(()=>{});keys.push(api_key)}
let bad=0;
for(let g=0;g<C.length;g+=4){await Promise.all(C.slice(g,g+4).map(async([name,reason,lang,turns,exp],i)=>{const key=keys[i];
 const ndr=await post(`${TMS}/v1/sandbox/ndr`,{reason_code:reason,language:lang==='hinglish'?null:lang},key);
 const conv=await post(`${APP}/api/eval/conversations`,{awb:ndr.awb,tms_api_key:key});
 const log=['A: '+conv.messages.map(m=>m.text).join(' / ')];
 for(const t of turns){const r=await post(`${APP}/api/eval/conversations/${conv.conversation_id}/messages`,{text:t});log.push('C: '+t,'A: '+r.messages.map(m=>m.text).join(' / '))}
 const a=await (await fetch(`${TMS}/v1/sandbox/audit/${ndr.awb}`,{headers:{authorization:`Bearer ${key}`}})).json();
 const got=a.writes.map(w=>w.action==='reattempt'?`reattempt ${w.body.date} ${w.body.slot}`:w.action==='address'?`address|${w.body.pincode}`:w.action);
 const ok=JSON.stringify(got)===JSON.stringify(exp);if(!ok)bad++;
 console.log(`${ok?'ok  ':'FAIL'} ${name} got ${JSON.stringify(got)}${ok?'':' want '+JSON.stringify(exp)+'\n   '+log.join('\n   ')}`);
}))}
console.log(bad?bad+' failed':'all passed');
process.exitCode = bad ? 1 : 0;
