/** Undo/redo stack based on reversible commands. */

export interface Command {
  /** Short German description, shown in tooltips ("Füllfarbe ändern"). */
  readonly label: string;
  apply(): void;
  revert(): void;
}

export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** The command that was on top of the undo stack when the file was last saved. */
  private savedTop: Command | null = null;

  execute(command: Command): void {
    command.apply();
    this.undoStack.push(command);
    this.redoStack = [];
  }

  undo(): Command | null {
    const command = this.undoStack.pop();
    if (!command) return null;
    command.revert();
    this.redoStack.push(command);
    return command;
  }

  redo(): Command | null {
    const command = this.redoStack.pop();
    if (!command) return null;
    command.apply();
    this.undoStack.push(command);
    return command;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get nextUndo(): Command | null {
    return this.undoStack.at(-1) ?? null;
  }

  get nextRedo(): Command | null {
    return this.redoStack.at(-1) ?? null;
  }

  markSaved(): void {
    this.savedTop = this.nextUndo;
  }

  get isDirty(): boolean {
    return this.nextUndo !== this.savedTop;
  }
}
