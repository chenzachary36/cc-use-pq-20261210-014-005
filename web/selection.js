// 所选报告版次的单一事实来源：版次切换后，上一版迟到的响应一律作废，
// 不允许出现摘要来自新版、分页或曲线仍来自已分享旧版的混合内容。
export class Selection {
  constructor(version,minute) {
    this.version=version;
    this.minute=minute;
    this.generation=0;
    this.pinned=false;
    this.listeners=new Set();
  }
  current() {
    return { version:this.version,minute:this.minute,generation:this.generation };
  }
  // 用户主动选择版次即钉住；同一版次重复选择不触发重载。
  choose(version,minute=this.minute) {
    if (version === this.version) return false;
    this.version=version;
    this.minute=minute;
    this.pinned=true;
    this.generation+=1;
    for (const listener of this.listeners) listener(this.current());
    return true;
  }
  // 回到当前发布版，解除钉住，恢复跟随新办理。
  followHead(version,minute) {
    this.minute=minute;
    this.pinned=false;
    if (version === this.version) return false;
    this.version=version;
    this.generation+=1;
    for (const listener of this.listeners) listener(this.current());
    return true;
  }
  // 新办理或刷新产生新版：仅在未钉旧版时把目录前移，钉住的旧版可继续完整复现。
  advance(version,minute) {
    this.minute=minute;
    if (this.pinned || this.version >= version) return false;
    this.version=version;
    this.generation+=1;
    for (const listener of this.listeners) listener(this.current());
    return true;
  }
  // 返回守卫：仅当请求发起时的版次与代号都仍最新才落盘。
  fresh(scope) {
    return scope.version === this.version && scope.generation === this.generation;
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
