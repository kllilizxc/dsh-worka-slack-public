import {Inbox} from './inbox'
import {SlackAPI,SlackError} from './protocol'

export class History {
  private pending?:Promise<void>
  private timer?:ReturnType<typeof setTimeout>
  private controller=new AbortController()
  constructor(private api:SlackAPI,private token:string,private box:Inbox,private self:string,private selfDM:string){}
  refresh(channels:string[]){
    if(this.controller.signal.aborted)return Promise.resolve()
    for(const channel of channels)if(!this.box.state.queue.includes(channel))this.box.state.queue.push(channel)
    this.box.save()
    return this.pending??=this.drain().finally(()=>{this.pending=undefined})
  }
  private async drain(){
    const state=this.box.state
    while(state.queue.length&&!this.controller.signal.aborted){
      if(state.retryAt>Date.now()){
        clearTimeout(this.timer)
        this.timer=setTimeout(()=>{void this.refresh([]).catch(()=>{})},state.retryAt-Date.now())
        return
      }
      const key=state.queue[0]
      const [channel,thread]=key.split('/')
      const oldest=state.cursors[key]??'0'
      let {cursor,latest}=state.pages[key]??{cursor:'',latest:oldest}
      try{
        do{
          const {data}=await this.api.call(thread?'conversations.replies':'conversations.history',this.token,{channel,oldest,cursor,limit:'15',...(thread?{ts:thread}:{})},this.controller.signal)
          if(this.controller.signal.aborted)return
          for(const m of data.messages){this.box.ingest({...m,channel},this.self,[channel],this.selfDM);if(m.ts>latest)latest=m.ts;const replyKey=channel+'/'+m.ts;if(!thread&&m.reply_count&&!state.queue.includes(replyKey))state.queue.push(replyKey)}
          cursor=data.response_metadata?.next_cursor??''
          if(cursor){state.pages[key]={cursor,latest};this.box.save()}
        }while(cursor)
        state.cursors[key]=latest
        delete state.pages[key]
        state.queue.shift()
      }catch(error){
        if(this.controller.signal.aborted)return
        if(!(error instanceof SlackError)||!error.retryAt)throw error
        state.retryAt=error.retryAt
      }
      this.box.save()
    }
  }
  async stop(){clearTimeout(this.timer);this.controller.abort();await this.pending}
}
