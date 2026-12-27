import {Campaign} from './campaign'

export const saveKey='wall.siege.campaign'

// A damaged, newer or concurrently modified save remains available for recovery.
export class SaveSlot {
  private last:string|null=null
  warning=''
  constructor(private storage:()=>Pick<Storage,'getItem'|'setItem'>=()=>localStorage,private day?:number){}
  private get key(){return this.day===undefined?saveKey:'wall.siege.daily.'+this.day}
  read(){
    try{
      this.last=this.storage().getItem(this.key)
      if(this.last!==null){
        const snapshot=Campaign.resume(this.last)
        if(snapshot.run.daily!==(this.day!==undefined)||snapshot.run.daily&&snapshot.run.seed!==this.day)
          throw Error('检查点与模式不符')
        return snapshot
      }
    }catch{
      this.warning='无法读取本机存档，已保留原数据。本页进度不会自动保存。'
    }
  }
  check(){
    if(this.warning)return
    try{
      if(this.storage().getItem(this.key)!==this.last)
        this.warning='其他页面已更新进度。为保留该存档，本页已停止自动保存。'
    }catch{
      this.warning='本机存储不可用，本页进度不会自动保存。'
    }
  }
  write(snapshot:string){
    this.check()
    if(this.warning||snapshot===this.last)return
    try{
      this.storage().setItem(this.key,snapshot)
      this.last=snapshot
    }catch{
      this.warning='本机存储不可用，本页进度不会自动保存。'
    }
  }
}
