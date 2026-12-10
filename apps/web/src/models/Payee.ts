import { observable } from "mobx";
import { type Fields, type Read, text, texts } from "./fields";
import { Model } from "./Model";

export class Payee extends Model {
  static readonly defaults: Fields = { name: "", importNames: [] };

  @observable
  accessor name: string = "";

  /** Raw counterparty names from bank statements that map to this payee */
  @observable
  accessor importNames: string[] = [];

  get prefix() {
    return "p";
  }

  get defaults() {
    return Payee.defaults;
  }

  toFields(): Fields {
    return { name: this.name, importNames: [...this.importNames] };
  }

  load(read: Read) {
    this.name = text(read("name"));
    this.importNames = texts(read("importNames"));
  }

  setName(name: string) {
    this.change((p) => {
      p.name = name;
    });
  }

  addImportName(rawName: string) {
    const trimmed = rawName.trim();
    if (!trimmed || this.importNames.includes(trimmed)) return;
    this.change((p) => {
      p.importNames = [...p.importNames, trimmed];
    });
  }
}
