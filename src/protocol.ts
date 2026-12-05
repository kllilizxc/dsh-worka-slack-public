export class SlackError extends Error {
  constructor(message:string, readonly retryAt=0){ super(message) }
}
export class SlackAPI {
  constructor(private base='https://slack.com/api/') {}
  async call(method:string,token:string,params:Record<string,string>={},signal?:AbortSignal) {
    const response=await fetch(this.base+method,{method:'POST',redirect:'error',signal,
      headers:{authorization:'Bearer '+token},body:new URLSearchParams(params)})
    if(response.status===429)throw new SlackError('ratelimited',Date.now()+1000*Math.max(1,Number(response.headers.get('retry-after'))||60))
    if(!response.ok)throw new SlackError('HTTP '+response.status)
    const data=await response.json()
    if(!data.ok)throw new SlackError(data.error)
    return {data,scopes:(response.headers.get('x-oauth-scopes')??'').split(',').map(x=>x.trim()).filter(Boolean)}
  }
  async diagnose(kind:'xapp'|'xoxb'|'xoxp',token:string,required:string[]) {
    if(!token.startsWith(kind+'-'))throw new SlackError('wrong_token_type')
    const {data,scopes}=await this.call(kind==='xapp'?'apps.connections.open':'auth.test',token)
    return {team:data.team_id,user:data.user_id,missing:required.filter(scope=>!(kind==='xapp'&&scope==='connections:write')&&!scopes.includes(scope))}
  }
}
export class SocketFeed {
  private generation=0
  private socket?:WebSocket
  private timer?:ReturnType<typeof setTimeout>
  private pending?:AbortController
  constructor(private api:SlackAPI,private token:string,private receive:(event:any)=>void,private catchUp:()=>void){}
  start(){
    this.stop()
    const generation=this.generation
    const connect=async()=>{
      if(generation!==this.generation)return
      this.pending=new AbortController()
      try{
        const {data}=await this.api.call('apps.connections.open',this.token,{},this.pending.signal)
        if(generation!==this.generation)return
        const ws=this.socket=new WebSocket(data.url)
        ws.onmessage=({data})=>{
          if(generation!==this.generation)return
          const envelope=JSON.parse(String(data))
          if(envelope.type==='disconnect'){ws.close();return}
          if(envelope.type==='hello')this.catchUp()
          if(envelope.envelope_id){
            this.receive(envelope.payload)
            ws.send(JSON.stringify({envelope_id:envelope.envelope_id}))
          }
        }
        ws.onclose=()=>{if(generation===this.generation)this.timer=setTimeout(connect,250)}
      }catch(error){if(generation===this.generation)this.timer=setTimeout(connect,Math.max(1000,(error instanceof SlackError?error.retryAt:0)-Date.now()))}
    }
    void connect()
  }
  stop(){this.generation++;clearTimeout(this.timer);this.pending?.abort();this.socket?.close();this.socket=undefined}
}
