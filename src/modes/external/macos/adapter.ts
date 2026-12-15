import type { Clock } from '../../../engine/controller.ts'
import { AdapterError, type Availability, type Control, type DeliveryReceipt, type DeliveryStatus, type ExternalAdapter, type TargetApp } from '../connection.ts'
import type { Bridge } from './bridge.ts'

function empty():DeliveryStatus {
  return {method:'accessibility-insertion',confirmed:0,failed:0,unsupported:0}
}

export class MacAdapter implements ExternalAdapter {
  private bridge?: Bridge
  private connected?: TargetApp
  private run?: string
  private phase: 'idle'|'armed'|'active'|'paused' = 'idle'
  private unlisten?: () => void
  private status = empty()
  private disposed = false
  private writing = false
  private pauseRequested = false
  private inflightWrite: Promise<void> | null = null
  private pausing: Promise<void> | null = null
  private generation = 0

  constructor(bridge?:Bridge) {this.bridge=bridge}

  private get host() {
    if (this.disposed) throw new AdapterError('cancelled')
    if (!this.bridge) throw new AdapterError('transport')
    return this.bridge
  }

  async initialize():Promise<Availability>{
    if(!this.bridge) return {permission:'unavailable',targets:[]}
    const info = await this.host.call({op:'inspect'})
    if(!info.targets || typeof info.granted !== 'boolean') throw new AdapterError('transport')
    return {permission: info.granted ? 'granted':'denied',targets:info.targets}
  }

  async requestPermission(): Promise<Availability> {
    if (!this.bridge) return { permission: 'unavailable', targets: [] }
    const info = await this.host.call({ op: 'requestPermission' })
    if (!info.targets || typeof info.granted !== 'boolean') throw new AdapterError('transport')
    return { permission: info.granted ? 'granted' : 'denied', targets: info.targets }
  }

  async checkPermissions(){return (await this.initialize()).permission}
  async checkAvailability(id:string){
    return (await this.initialize()).targets.some(t=>t.id===id && t.available)
  }

  async connect(id:string){
    if (this.connected) throw new AdapterError('unauthorized')
    const generation=++this.generation
    const info = await this.initialize()
    if(info.permission!=='granted') throw new AdapterError('permission')
    const target=info.targets.find(t=>t.id===id && t.available)
    if (!target) throw new AdapterError('unavailable')
    if (generation!==this.generation) throw new AdapterError('cancelled')
    await this.host.call({op:'connect',id})
    if (generation!==this.generation) throw new AdapterError('cancelled')
    this.connected=target
    this.status=empty()
    return target
  }

  async arm(text:string,authorized:boolean,control:(event:Control)=>void){
    if(!authorized || !text || !this.connected || this.run) throw new AdapterError('unauthorized')
    this.status=empty()
    const run=crypto.randomUUID()
    this.run=run
    this.phase='armed'
    this.unlisten=this.host.listen((token,event)=>{
      if(token!==run || run!==this.run) return
      if(event==='begin' || event==='resume') {
        if(this.phase!==(event==='begin'?'armed':'paused')) return
        this.pauseRequested=false
        this.phase='active'
      } else if (event==='pause'){
        if(this.phase!=='active') return
      } else {
        if(event!=='stop'){
          this.status.lastError=event
          if(event==='unsupported') this.status.unsupported++
        }
        this.cancel()
      }
      control(event)
    })
    try {await this.host.call({op:'arm',run,text,authorized:true})}
    catch(error){if(this.run===run) this.cancel();throw error}
  }

  async pause(){
    const run=this.run
    if (!run || this.phase!=='active') return
    if (this.pausing) return this.pausing
    this.pauseRequested=true
    let task: Promise<void> | null = null
    task = (async () => {
      try {
        if (this.inflightWrite) await this.inflightWrite
        if (this.run!==run || this.phase!=='active' || !this.pauseRequested) return
        this.phase='paused'
        await this.host.call({op:'pause',run})
      } finally {
        if (this.run===run) this.pauseRequested=false
        if (this.pausing===task) this.pausing=null
      }
    })()
    this.pausing=task
    return task
  }
  async resume(){
    if (this.run && this.phase==='paused') await this.host.call({op:'resume',run:this.run})
  }

  async deliverText(text:string,signal:AbortSignal):Promise<DeliveryReceipt>{
    const run=this.run
    if(signal.aborted) throw new AdapterError('cancelled')
    if(!run || this.phase!=='active' || this.pauseRequested || this.writing || !text) throw new AdapterError('unauthorized')
    this.writing=true
    const abort=()=>{if(run===this.run) this.cancel()}
    signal.addEventListener('abort',abort,{once:true})
    let markSettled!: () => void
    const settled=new Promise<void>((resolve) => { markSettled=resolve })
    this.inflightWrite=settled
    try {
      const result=await this.host.call({op:'write',run,text})
      if (this.run!==run || signal.aborted) throw new AdapterError('cancelled')
      if (result.confirmed!==text) throw new AdapterError('unconfirmed')
      this.status.confirmed+=Array.from(result.confirmed).length
      return {confirmed:result.confirmed,verification:'readback'}
    } catch(error){
      if(this.run!==run) throw new AdapterError('cancelled')
      const failure=error instanceof AdapterError ? error : new AdapterError('transport')
      this.status.lastError=failure.code
      if (failure.code==='unsupported') this.status.unsupported++
      else this.status.failed++
      this.cancel()
      throw failure
    } finally {
      if(this.run===run) {
        this.writing=false
        if (this.inflightWrite===settled) this.inflightWrite=null
      }
      signal.removeEventListener('abort',abort)
      markSettled()
    }
  }

  getDeliveryStatus(){return {...this.status}}
  getClock(): Clock | undefined {
    return this.run ? this.bridge?.createClock?.(this.run) : undefined
  }
  cancel(){
    const run=this.run
    this.run=undefined
    this.phase='idle'
    this.writing=false
    this.pauseRequested=false
    this.inflightWrite=null
    this.pausing=null
    this.unlisten?.()
    this.unlisten=undefined
    if(run) void this.bridge?.call({op:'cancel',run}).catch(()=>{})
  }

  async disconnect(){
    this.generation++
    this.cancel()
    this.connected=undefined
    if(!this.disposed) await this.bridge?.call({op:'disconnect'})
  }
  async dispose(){
    const cleanup=this.disconnect()
    this.disposed=true
    await cleanup
  }
}
