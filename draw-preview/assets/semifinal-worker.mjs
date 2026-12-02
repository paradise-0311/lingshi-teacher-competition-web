import {drawSemifinal} from './semifinal-core.mjs?v=20261202-r4';
self.onmessage=event=>{
  try { self.postMessage({ok:true,result:drawSemifinal(event.data.prepared,{shuffleOrder:false})}); }
  catch(error){self.postMessage({ok:false,error:error.message,code:error.code});}
};
