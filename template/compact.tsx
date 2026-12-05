import {NoteSurface,NoteHeader,QueryState,useNote} from '@realiz3r/worka-react'
export default function Compact(){const {useQuery}=useNote<typeof import('./actions')>();return <NoteSurface header={<NoteHeader name="Slack 收件箱"/>}><QueryState query={useQuery('inbox',{})}>{s=><p>演示 · {s.threads.filter(t=>!t.read).length} 个未读线程</p>}</QueryState></NoteSurface>}
