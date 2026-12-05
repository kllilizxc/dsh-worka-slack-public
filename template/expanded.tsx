import {Button} from '@/components/ui/button'
import {useState} from 'react'
import {NoteHeader,NoteSurface} from '@realiz3r/worka-react'
import Live from './live'
export default function Expanded(){
 const [demo,setDemo]=useState(true)
 return <NoteSurface header={<NoteHeader name="Slack（通用标准版 Socket Mode）"/>}><div className="min-w-0 space-y-4">
 <nav aria-label="收件来源" className="flex flex-wrap gap-2">{['演示收件','本机连接'].map((label,i)=><Button key={label} size="sm" variant={demo===(i===0)?'default':'outline'} onClick={()=>setDemo(i===0)}>{label}</Button>)}</nav>
 <Live key={String(demo)} demo={demo}/></div></NoteSurface>
}
