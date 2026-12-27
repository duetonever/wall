import {Campaign} from './campaign'

export const saveKey='wall.siege.campaign'

// A damaged, newer or concurrently modified save remains available for recovery.
export class SaveSlot {
  private last:string|null=null
  warning=''
  constructor(private storage:()=>Pick<Storage,'getItem'|'setItem'>=()=>localStorage){}
  read(){
    try{
      this.last=this.storage().getItem(saveKey)
      if(this.last!==null)return Campaign.resume(this.last)
    }catch{
      this.warning='无法读取本机存档，已保留原数据。本页进度不会自动保存。'
    }
  }
  write(snapshot:string){
    if(this.warning||snapshot===this.last)return
    try{
      const storage=this.storage()
      if(storage.getItem(saveKey)!==this.last){
        this.warning='其他页面已更新进度。为保留该存档，本页已停止自动保存。'
        return
      }
      storage.setItem(saveKey,snapshot)
      this.last=snapshot
    }catch{
      this.warning='本机存储不可用，本页进度不会自动保存。'
    }
  }
}
