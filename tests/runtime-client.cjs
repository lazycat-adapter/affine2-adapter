// Real Socket.IO polling transport using only Node built-ins and the image's
// native CRDT module. No npm install, external site or direct database writes.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const nativeFile=fs.readdirSync('/app/dist').find(f=>/^server-native\..*\.node$/.test(f));
if(!nativeFile)throw Error('Missing AFFiNE native module in /app/dist');
const native=require(path.join('/app/dist',nativeFile));
const input=JSON.parse(process.env.AFFINE_TEST);
const base='http://127.0.0.1:3010';
const headers={Cookie:input.cookie};
class Socket {
  constructor(){this.id=0;this.events=[];this.protocolVersion=1;}
  async request(method,data){
    const url=base+'/socket.io/?EIO=4&transport=polling'+(this.sid?'&sid='+this.sid:'')+'&t='+Date.now();
    const res=await fetch(url,{method,headers:{...headers,'Content-Type':'text/plain'},body:data,signal:AbortSignal.timeout(30000)});
    if(!res.ok)throw Error('Socket.IO HTTP '+res.status+': '+await res.text());
    return res.text();
  }
  async poll(){
    const packets=(await this.request('GET')).split('\x1e');
    for(const p of packets){if(p==='2')await this.request('POST','3');else if(p.startsWith('42'))this.events.push(JSON.parse(p.slice(2)));}
    return packets;
  }
  async join(docIds=[]){
    const spaces=docIds.length
      ?docIds.map(docId=>({spaceType:'workspace',spaceId:input.workspace,docId}))
      :[{spaceType:'workspace',spaceId:input.workspace}];
    let joined;
    try{
      joined=await this.call('space:join-batch',{
        spaces,
        clientVersion:input.client_version,
        protocolVersion:this.protocolVersion,
      });
    }catch(error){
      if(this.protocolVersion===1&&/WORKSPACE_SYNC_UNAVAILABLE/.test(error.message)){
        this.protocolVersion=2;
        joined=await this.call('space:join-batch',{
          spaces,
          clientVersion:input.client_version,
          protocolVersion:this.protocolVersion,
        });
      }else{
        throw error;
      }
    }
    if(!joined.success)throw Error('Workspace synchronization join rejected');
  }
  async open(){
    const raw=await this.request('GET');if(!raw.startsWith('0'))throw Error('Bad Engine.IO handshake: '+raw);
    this.sid=JSON.parse(raw.slice(1)).sid;await this.request('POST','40');await this.poll();
    await this.join();
  }
  async call(event,payload){
    const id=++this.id;await this.request('POST','42'+id+JSON.stringify([event,payload]));
    for(let count=0;count<10;count++)for(const packet of await this.poll()){
      if(packet.startsWith('43'+id+'[')){
        const result=JSON.parse(packet.slice(2+String(id).length))[0];
        if(result.error)throw Error(JSON.stringify(result.error));
        if(!('data' in result))throw Error('Missing synchronization result: '+JSON.stringify(result));
        return result.data;
      }
    }
    throw Error('Missing Socket.IO acknowledgment: '+event);
  }
  async close(){if(this.sid)await this.request('POST','41');}
}
async function graphql(query,variables){
  const res=await fetch(base+'/graphql',{method:'POST',headers:{...headers,'Content-Type':'application/json','Apollo-Require-Preflight':'true'},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(30000)});
  const result=await res.json();if(result.errors)throw Error(JSON.stringify(result.errors));return result.data;
}
async function main(){
  const socket=new Socket();await socket.open();
  let peer;
  try{
    let records=input.expected;
    if(!records){
      peer=new Socket();await peer.open();
      const ids={document:crypto.randomUUID(),whiteboard:crypto.randomUUID()};
      const blobBytes=Buffer.from('AFFiNE attachment 中文验证');
      const blobKey=crypto.createHash('sha256').update(blobBytes).digest('base64url');
      const file=new Blob([blobBytes],{type:'text/plain'}),form=new FormData();
      form.append('operations',JSON.stringify({query:'mutation($workspaceId:String!,$blob:Upload!){setBlob(workspaceId:$workspaceId,blob:$blob)}',variables:{workspaceId:input.workspace,blob:null}}));
      form.append('map',JSON.stringify({'0':['variables.blob']}));form.append('0',file,blobKey);
      const response=await fetch(base+'/graphql',{method:'POST',headers:{...headers,'Apollo-Require-Preflight':'true'},body:form});const value=await response.json();
      if(value.errors)throw Error(JSON.stringify(value.errors));
      const docBuf=native.createDocWithMarkdown('中文文档验证',`AFFiNE adapter persistence 中文验证\n\n![adapter-test](${blobKey})`,ids.document);
      const wbBuf=native.createDocWithMarkdown('白板验证','AFFiNE whiteboard 中文验证',ids.whiteboard);
      await socket.join([input.workspace]);
      let existingRoot=Buffer.alloc(0);
      let rootIntent='create';
      try{
        const loadedRoot=await socket.call('space:load-doc',{spaceType:'workspace',spaceId:input.workspace,docId:input.workspace});
        existingRoot=Buffer.from(loadedRoot.missing,'base64');
        rootIntent='update';
      }catch(error){
        if(!/DOC_NOT_FOUND|DocNotFound|not found/i.test(error.message))throw error;
      }
      const r1=native.addDocToRootDoc(existingRoot,ids.document,'中文文档验证');
      const r2=native.addDocToRootDoc(r1,ids.whiteboard,'白板验证');
      const rootUpdate=native.mergeUpdates([r1,r2]);
      await socket.call('space:push-doc-update',{spaceType:'workspace',spaceId:input.workspace,docId:input.workspace,update:Buffer.from(rootUpdate).toString('base64'),intent:rootIntent});
      await socket.call('space:push-doc-update',{spaceType:'workspace',spaceId:input.workspace,docId:ids.document,update:Buffer.from(docBuf).toString('base64'),intent:'create'});
      await socket.call('space:push-doc-update',{spaceType:'workspace',spaceId:input.workspace,docId:ids.whiteboard,update:Buffer.from(wbBuf).toString('base64'),intent:'create'});
      await socket.join([ids.document,ids.whiteboard]);
      await peer.join([ids.document]);
      const delta=native.updateDocWithMarkdown(docBuf,`AFFiNE adapter persistence 中文验证\n\nSync broadcast check\n\n![adapter-test](${blobKey})`,ids.document);
      await socket.call('space:push-doc-update',{spaceType:'workspace',spaceId:input.workspace,docId:ids.document,update:Buffer.from(delta).toString('base64'),intent:'update'});
      await peer.poll();
      if(!peer.events.some(([event,payload])=>event==='space:broadcast-doc-updates'&&payload.docId===ids.document))throw Error('A second synchronization client did not receive the document update');
      records={...ids,blob:value.data.setBlob};
    }
    const result={...records};
    await socket.join([records.document,records.whiteboard]);
    for(const kind of ['document','whiteboard']){
      const loaded=await socket.call('space:load-doc',{spaceType:'workspace',spaceId:input.workspace,docId:records[kind]});
      const parsed=native.parsePageDoc(Buffer.from(loaded.missing,'base64'));
      const expectedTitle=kind==='document'?'中文文档验证':'白板验证';
      if(parsed.title!==expectedTitle)throw Error('Document title did not survive synchronization: '+JSON.stringify(parsed));
      if(kind==='document'&&(!parsed.summary.includes('AFFiNE adapter persistence 中文验证')||!parsed.summary.includes('Sync broadcast check')))throw Error('Document body did not survive synchronization: '+JSON.stringify(parsed));
      if(kind==='whiteboard'&&!parsed.summary.includes('AFFiNE whiteboard 中文验证'))throw Error('Whiteboard content missing: '+JSON.stringify(parsed));
    }
    const blob=await fetch(base+'/api/workspaces/'+input.workspace+'/blobs/v1/'+encodeURIComponent(records.blob)+'?sourceType=currentDoc&docId='+encodeURIComponent(records.document),{headers});
    if(!blob.ok||await blob.text()!=='AFFiNE attachment 中文验证')throw Error('Uploaded attachment differs (HTTP '+blob.status+')');
    console.log(JSON.stringify(result));
  }finally{await socket.close();if(peer)await peer.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
