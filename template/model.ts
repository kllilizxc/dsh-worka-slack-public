import {binding,defineNote,z} from '@realiz3r/worka-runtime'
export const row=z.object({id:z.string(),channel:z.string(),kind:z.string(),text:z.string(),read:z.boolean(),route:z.string(),updates:z.array(z.string())})
export const state=z.object({selected:z.array(z.string()),threads:z.array(row)})
export const note=defineNote({bindings:{
 xapp:binding.secret('worka.slack-public.xapp',{optional:true,description:'应用连接令牌（xapp）'}),
 xoxb:binding.secret('worka.slack-public.xoxb',{optional:true,description:'机器人读取令牌（xoxb）'}),
 xoxp:binding.secret('worka.slack-public.xoxp',{optional:true,description:'个人读取令牌（xoxp，可选）'})
},state:{schema:state,initial:{selected:['release'],threads:[
{id:'release-42',channel:'release',kind:'重点频道',text:'支付回归发现重复扣款，请在发布前复核。',updates:['已复现，影响移动端重试流程。'],read:false,route:''},
{id:'dm-1',channel:'direct',kind:'DM',text:'客户希望周四前收到迁移计划。',updates:[],read:false,route:''},
{id:'memo-1',channel:'direct',kind:'Self-DM',text:'提醒自己整理下次复盘的时间线。',updates:[],read:false,route:''},
{id:'mention-1',channel:'support',kind:'@提及',text:'@我 请确认工单 812 是否已合入修复。',updates:[],read:false,route:''},
{id:'support-2',channel:'support',kind:'重点频道',text:'客服更新了周末值班交接清单。',updates:[],read:false,route:''}
]}}})
