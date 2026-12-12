export type UpdateState = "idle" | "waiting" | "applied" | "deferred";

export class UpdateGate {
  state: UpdateState = "idle";
  lastGood = "A";

  request(activeVoices: number, recording: boolean, exporting: boolean): UpdateState {
    if (activeVoices > 0 || recording || exporting) {
      this.state = "deferred";
      return this.state;
    }
    this.state = "waiting";
    return this.state;
  }

  apply(ok: boolean): UpdateState {
    if (this.state !== "waiting") return this.state;
    if (!ok) {
      this.state = "idle";
      return this.state;
    }
    this.lastGood = "B";
    this.state = "applied";
    return this.state;
  }

  rollback(): UpdateState {
    this.lastGood = "A";
    this.state = "idle";
    return this.state;
  }
}
