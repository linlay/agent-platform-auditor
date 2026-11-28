import { Check, ChevronDown, CircleAlert, X } from "lucide-react"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"
import { createPortal } from "react-dom"
import { labels } from "./domain"

type Option = { value: string; label: string; disabled?: boolean }
export function Select({label,value,options,onChange,disabled,hideLabel}:{
  label:string; value:string; options:Option[]; onChange:(value:string)=>void; disabled?:boolean; hideLabel?:boolean
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const [open,setOpen] = useState(false)
  const [focus,setFocus] = useState(-1)
  const selected = options.findIndex(o=>o.value===value)
  const enabled = options.map((o,i)=>o.disabled ? -1 : i).filter(i=>i>=0)
  useEffect(()=>{
    if (!open) return
    const outside=(event: PointerEvent)=>{ if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false) }
    document.addEventListener("pointerdown",outside)
    return ()=>document.removeEventListener("pointerdown",outside)
  },[open])
  useEffect(()=>{ if (open && focus>=0) document.getElementById(`${id}-opt-${focus}`)?.scrollIntoView({block:"nearest"}) },[open,focus,id])
  function choose(i:number) {
    if (options[i] && !options[i].disabled) onChange(options[i].value)
    setOpen(false)
  }
  function key(event:KeyboardEvent<HTMLButtonElement>) {
    const current=enabled.indexOf(focus)
    switch(event.key) {
      case "ArrowDown": case "ArrowUp":
        event.preventDefault()
        setOpen(true)
        if (!open) setFocus(enabled.includes(selected) ? selected : enabled[0] ?? -1)
        else setFocus(enabled[Math.max(0,Math.min(enabled.length-1,current+(event.key==="ArrowDown"?1:-1)))] ?? -1)
        break
      case "Home": case "End":
        event.preventDefault(); setOpen(true);setFocus((event.key==="Home"?enabled[0]:enabled.at(-1)) ?? -1);break
      case "Enter": case " ":
        event.preventDefault()
        if(open) choose(focus)
        else {setOpen(true);setFocus(enabled.includes(selected)?selected:enabled[0] ?? -1)}
        break
      case "Escape": if (open) {event.stopPropagation();event.preventDefault();setOpen(false)} break
      case "Tab":setOpen(false);break
    }
  }
  return <div className="select-control" ref={root}>
    <button type="button" className="field combo" role="combobox" aria-expanded={open}
      aria-controls={open?`${id}-list`:undefined} aria-activedescendant={open && focus>=0 ? `${id}-opt-${focus}`:undefined}
      aria-label={label} disabled={disabled} onKeyDown={key} onClick={()=>{setOpen(!open);setFocus(selected>=0?selected:enabled[0]??-1)}}>
      <span>{options[selected]?.label ?? (hideLabel ? label : "请选择")}</span><ChevronDown size={16}/>
    </button>
    {open && !disabled && <ul role="listbox" aria-label={label} className="options" id={`${id}-list`}>
      {options.map((o,i)=><li key={o.value} id={`${id}-opt-${i}`} role="option" aria-selected={i===selected}
        aria-disabled={o.disabled||undefined} className={i===focus?"highlight":undefined} onMouseDown={e=>e.preventDefault()}
        onMouseMove={()=>{if(!o.disabled)setFocus(i)}} onClick={()=>{if(!o.disabled) choose(i)}}><span>{o.label}</span>{i===selected && <Check size={15}/>}</li>)}
    </ul>}
  </div>
}

export function HelpTip({label,children}:{label:string;children:ReactNode}){
  const id=useId()
  const root=useRef<HTMLDivElement>(null)
  const button=useRef<HTMLButtonElement>(null)
  const note=useRef<HTMLDivElement>(null)
  const [open,setOpen]=useState(false)
  useLayoutEffect(()=>{
    if(!open)return
    const align=()=>{
      const anchor=button.current?.getBoundingClientRect()
      const bounds=note.current?.getBoundingClientRect()
      if(!anchor || !bounds || !note.current)return
      note.current.style.left=`${Math.max(12,Math.min(anchor.left,innerWidth-bounds.width-12))}px`
      const below=anchor.bottom+6
      note.current.style.top=`${below+bounds.height<=innerHeight-12?below:Math.max(12,anchor.top-bounds.height-6)}px`
    }
    align()
    window.addEventListener("resize",align)
    window.addEventListener("scroll",align,true)
    return()=>{window.removeEventListener("resize",align);window.removeEventListener("scroll",align,true)}
  },[open])
  useEffect(()=>{
    if(!open)return
    const closeOutside=(event:PointerEvent)=>{
      if(event.target instanceof Node && !root.current?.contains(event.target) && !note.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("pointerdown",closeOutside)
    return()=>document.removeEventListener("pointerdown",closeOutside)
  },[open])
  return <div ref={root} className="help-tip"
    onKeyDown={event=>{if(event.key==="Escape" && open){event.preventDefault();event.stopPropagation();setOpen(false);button.current?.focus()}else if(event.key==="Tab")setOpen(false)}}>
    <button ref={button} type="button" className="icon ghost" aria-label={label} aria-expanded={open} aria-controls={open?id:undefined}
      onClick={()=>setOpen(value=>!value)}><CircleAlert aria-hidden="true"/></button>
    {open && createPortal(<div ref={note} id={id} className="help-popover" role="note">{children}</div>,document.body)}
  </div>
}

export function Dialog({label,children,onClose,footer}:{label:string;children:ReactNode;onClose:()=>void;footer?:ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null)
  const id=useId()
  useEffect(()=>{dialog.current?.showModal()},[])
  return <dialog ref={dialog} aria-labelledby={id} onCancel={e=>{e.preventDefault();onClose()}}><div className="dialog-layout">
    <header><h2 id={id}>{label}</h2><button type="button" title="关闭" aria-label="关闭" className="icon ghost" onClick={onClose}><X/></button></header>
    <div className="dialog-body">{children}</div>
    {footer && <footer>{footer}</footer>}
  </div></dialog>
}
export function Badge({status}:{status:string}){return <span className={`badge badge-${status}`}>{labels[status]??status}</span>}
export function Empty({children}:{children:ReactNode}){return <div className="empty">{children}</div>}
export function Code({value,label}:{value:string;label:string}){
  const [all,setAll]=useState(false)
  const clipped=value.length>16000 && !all
  return <div className="code-wrap"><pre tabIndex={0} aria-label={label}>{clipped ? value.slice(0,16000) : value || "（空）"}</pre>
    {clipped && <button type="button" onClick={()=>setAll(true)}>显示全部（{value.length.toLocaleString()} 字符）</button>}
  </div>
}
