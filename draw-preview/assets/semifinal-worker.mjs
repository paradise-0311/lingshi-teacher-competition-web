import {drawSemifinal} from './semifinal-core.mjs';
self.onmessage=event=>{
  try { self.postMessage({ok:true,result:drawSemifinal(event.data.prepared,{shuffleOrder:false})}); }
  catch(error){self.postMessage({ok:false,error:error.message,code:error.code});}
};
