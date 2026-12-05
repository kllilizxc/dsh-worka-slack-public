import {z} from '@realiz3r/worka-runtime'
import {note,state} from './model'
export {note}
export const inbox=note.query({description:'读取演示收件及频道偏好',output:state},ctx=>ctx.state.get())
export const select=note.mutation({description:'选择演示重点频道',input:z.object({selected:z.array(z.string())})},(ctx,input)=>ctx.state.patch(input))
export const handle=note.mutation({description:'更新演示线程已读与分流',input:z.object({id:z.string(),route:z.enum(['dispatch','context','skip','read'])})},async(ctx,{id,route})=>{
 const {threads}=await ctx.state.get()
 await ctx.state.patch({threads:threads.map(t=>t.id===id?{...t,read:true,route:route==='read'?t.route:route}:t)})
})
export const connection=note.action({
 description:'检查应用连接与读取权限，诊断授权、选择频道并操作真实收件',
 input:z.object({method:z.enum(['setup','diagnose','catalog','select','snapshot','start','pause','refresh','handle','demoSnapshot','demoSelect','demoHandle','demoFollow']),group:z.enum(['app','read']).optional(),channels:z.array(z.string()).optional(),id:z.string().optional(),route:z.enum(['read','dispatch','context','skip']).optional()})
 ,output:z.any()
},async(ctx,{method,...input})=>{
 try{return await ctx.host.extensions.request('slack-public',method,input)}catch(e){
 const raw=String(e)
 const guidance=raw.includes('缺少 slack-public')?'本机收件后台尚未加载。请在 Worka 插件管理中启用 Slack 通用版，然后重新打开便笺。':raw.includes('ENOENT')?'请先填写令牌，再检查授权。':raw.includes('待办')?'请先交办此线程，并确认 Slack 与待办便笺的连线。':raw.includes('invalid_auth')?'令牌无效，请更新安全凭据，再次检查。':'本次操作未完成。请检查配置、权限和频道选择后重试。'
 return {problem:guidance}
 }
})
