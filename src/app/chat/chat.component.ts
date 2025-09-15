import { Component, HostListener } from '@angular/core';
import { ChatService } from './chat.service';

interface PromptNode {
  id: number;
  x: number;          // absolute canvas position (px)
  y: number;
  input: string;
  context?: string;   // carried from selected text (not pasted into input)
  sending?: boolean;
  reply?: string;     // latest assistant text for this node
  parentId?: number;  // link to parent for edges/layout
}

interface Edge {
  from: number; // parent id
  to: number;   // child id
}

@Component({
  selector: 'app-chat',
  templateUrl: './chat.component.html',
  styleUrls: ['./chat.component.css'],
})
export class ChatComponent {
  // ---- visual/layout constants (tweak if you like) ----
  private readonly NODE_W = 720;      // match your card's max width
  private readonly NODE_H = 340;      // approximate card height
  private readonly GAP_X  = 32;       // horizontal gap between siblings
  private readonly GAP_Y  = 56;       // vertical gap parent -> children row
  private readonly PAD    = 16;       // canvas padding
  private readonly SIDE_LINK_THRESHOLD = 0.45; // how close in Y to count as “same row”

  // SVG edges layer size
  viewportW = Math.max(window.innerWidth, 1200);
  viewportH = Math.max(window.innerHeight, 900);

  // state
  nodes: PromptNode[] = [{ id: 1, x: 16, y: 16, input: '' }];
  nextId = 2;

  selectedText: string | null = null;
  activeId: number | null = null;

  private dragging: { id: number; dx: number; dy: number } | null = null;

  constructor(private chat: ChatService) {}

  // keep SVG layer sized to page
  @HostListener('window:resize')
  onResize() {
    this.viewportW = Math.max(window.innerWidth, document.body.scrollWidth, 1200);
    this.viewportH = Math.max(window.innerHeight, document.body.scrollHeight, 900);
  }

  /** Put a node on top when focused/clicked */
  setActive(id: number): void {
    this.activeId = id;
  }

  /** Enter = send (Shift+Enter = newline). `ion-textarea` passes a generic Event. */
  onEnter(event: Event, node: PromptNode): void {
    const e = event as KeyboardEvent;
    if (e.shiftKey) return;
    e.preventDefault?.();
    this.sendFrom(node);
  }

  /** Create a child. First child appears to the RIGHT; 2nd+ triggers a centered row BELOW. */
  addNodeFromSelection(source?: PromptNode): void {
    if (!this.selectedText) return;

    const parentId = source?.id;
    const id = this.nextId++;

    // Default placement if no parent: top-left.
    let x = this.PAD;
    let y = this.PAD;

    if (source) {
      const children = this.childrenOf(parentId!);
      if (children.length === 0) {
        // FIRST CHILD -> to the RIGHT, same Y
        x = source.x + this.NODE_W + this.GAP_X;
        y = source.y;
      } else {
        // For 2nd child we’ll place it below and then re-layout ALL children
        x = source.x;                       // temp x (will be overwritten by layout)
        y = source.y + this.NODE_H + this.GAP_Y;
      }
    }

    this.nodes.push({
      id,
      x, y,
      input: '',
      context: this.selectedText,
      parentId,
    });

    if (parentId) {
      const children = this.childrenOf(parentId);
      if (children.length >= 2) {
        // From the second child onward, center all children on a row below
        this.layoutChildren(parentId);
      }
      // expand SVG canvas if needed
      this.bumpViewportToFit(parentId);
    }

    this.activeId = id;
  }

  /** Empty-state: create a fresh node. */
  addBlankNode(): void {
    const id = this.nextId++;
    this.nodes.push({ id, x: this.PAD, y: this.PAD, input: '' });
    this.activeId = id;
  }

  removeNode(id: number): void {
    const removed = this.nodes.find(n => n.id === id);

    // Remove node and its direct children (simple prune)
    this.nodes = this.nodes.filter(n => n.id !== id && n.parentId !== id);

    if (removed?.parentId) {
      const sibs = this.childrenOf(removed.parentId);
      if (sibs.length >= 2) this.layoutChildren(removed.parentId);
    }

    if (this.activeId === id) this.activeId = null;
  }

  async sendFrom(node: PromptNode): Promise<void> {
    const prompt = node.input.trim();
    if (!prompt || node.sending) return;

    node.sending = true;
    try {
      node.reply = await this.chat.sendPrompt(prompt, node.context);
    } finally {
      node.sending = false;
    }
  }

  /** Capture selected text from a reply box to use as context. */
  captureSelection(evt: MouseEvent | KeyboardEvent): void {
    const host = evt.currentTarget as HTMLElement | null;
    if (!host) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) { this.selectedText = null; return; }

    const range = sel.getRangeAt(0);
    const within = host.contains(range.commonAncestorContainer) || range.intersectsNode(host);
    if (!within) { this.selectedText = null; return; }

    const text = sel.toString().replace(/\s+/g, ' ').trim();
    this.selectedText = text.length ? text : null;
  }

  clearSelection(): void {
    this.selectedText = null;
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }

  // ---------------- Dragging ----------------
  startDrag(node: PromptNode, e: MouseEvent): void {
    e.preventDefault();
    this.activeId = node.id;
    this.dragging = { id: node.id, dx: e.clientX - node.x, dy: e.clientY - node.y };
  }

  onDrag(e: MouseEvent): void {
    if (!this.dragging) return;
    const n = this.nodes.find(x => x.id === this.dragging!.id);
    if (!n) return;
    n.x = e.clientX - this.dragging.dx;
    n.y = e.clientY - this.dragging.dy;
  }

  endDrag(): void {
    if (this.dragging) {
      const moved = this.nodes.find(n => n.id === this.dragging!.id);
      if (moved) {
        // If a parent moved and it has 2+ children, keep them centered below.
        const kids = this.childrenOf(moved.id);
        if (kids.length >= 2) this.layoutChildren(moved.id);
        this.bumpViewportToFit(moved.id);
      }
    }
    this.dragging = null;
  }

  // ---------------- Helpers ----------------
  private childrenOf(parentId: number): PromptNode[] {
    return this.nodes.filter(n => n.parentId === parentId);
  }

  /** Center all children of a parent as a row beneath it. */
  private layoutChildren(parentId: number): void {
    const parent = this.nodes.find(n => n.id === parentId);
    if (!parent) return;

    const kids = this.childrenOf(parentId);
    if (kids.length === 0) return;

    const totalW = kids.length * this.NODE_W + (kids.length - 1) * this.GAP_X;
    const startX = (parent.x + this.NODE_W / 2) - totalW / 2;
    const y = parent.y + this.NODE_H + this.GAP_Y;

    let x = Math.max(this.PAD, startX);
    for (const k of kids) {
      k.x = Math.max(this.PAD, x);
      k.y = y;
      x += this.NODE_W + this.GAP_X;
    }
  }

  /** Make sure the SVG canvas is big enough for the parent and its children. */
  private bumpViewportToFit(parentId: number): void {
    const parent = this.nodes.find(n => n.id === parentId);
    if (!parent) return;
    const kids = this.childrenOf(parentId);

    const rightMost = Math.max(
      parent.x + this.NODE_W,
      ...kids.map(k => k.x + this.NODE_W),
    );
    const bottomMost = Math.max(
      parent.y + this.NODE_H,
      ...kids.map(k => k.y + this.NODE_H),
    );

    this.viewportW = Math.max(this.viewportW, rightMost + this.PAD);
    this.viewportH = Math.max(this.viewportH, bottomMost + this.PAD);
  }

  // ---------------- Edges (SVG) ----------------
  get edges(): Edge[] {
    return this.nodes
      .filter(n => typeof n.parentId === 'number')
      .map(n => ({ from: n.parentId as number, to: n.id }));
  }

  /** Build a cubic Bezier path:
   *  - If child is roughly to the RIGHT of parent (same row), connect right-center -> left-center.
   *  - Else connect bottom-center -> top-center (vertical).
   */
  pathFor(edge: Edge): string {
    const p = this.nodes.find(n => n.id === edge.from);
    const c = this.nodes.find(n => n.id === edge.to);
    if (!p || !c) return '';

    const pxCenter = p.x + this.NODE_W / 2;
    const pyCenter = p.y + this.NODE_H / 2;
    const cxCenter = c.x + this.NODE_W / 2;
    const cyCenter = c.y + this.NODE_H / 2;

    const sameRow =
      Math.abs(pyCenter - cyCenter) <= this.NODE_H * this.SIDE_LINK_THRESHOLD &&
      cxCenter > pxCenter; // child is to the right

    if (sameRow) {
      // Horizontal connection: parent right-center -> child left-center
      const ax = p.x + this.NODE_W;
      const ay = pyCenter;
      const bx = c.x;
      const by = cyCenter;
      const dx = Math.max(40, (bx - ax) * 0.5); // control distance
      return `M ${ax} ${ay} C ${ax + dx} ${ay}, ${bx - dx} ${by}, ${bx} ${by}`;
    } else {
      // Vertical connection: parent bottom-center -> child top-center
      const ax = pxCenter;
      const ay = p.y + this.NODE_H;
      const bx = cxCenter;
      const by = c.y;
      const midY = ay + (by - ay) * 0.5;
      return `M ${ax} ${ay} C ${ax} ${midY}, ${bx} ${midY}, ${bx} ${by}`;
    }
  }
}
