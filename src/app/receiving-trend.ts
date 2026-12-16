import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { PixPeriod } from './pix-period';
import { formatBRL } from './transactions';

export interface ReceivingTrendSeries {
  label:string;
  values:(number|null)[];
  windows?:{start:string;end:string}[];
  samples?:number[];
  dashed?:boolean;
}
type Format = 'count'|'currency'|'time'|'rate'|'ms';
const colors = ['var(--primary)','#527fbf','#15997d','#b87933','#9b647e','#757982'];
const number = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
const percent = new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});

@Component({
  selector:'pix-receiving-trend',
  template:`
    <div class="trend-legend">
      @for(line of series();track line.label;let i=$index) {
        <span><i [style.--line-color]="colors[i]" [class.dashed]="line.dashed"></i>{{ line.label }}</span>
      }
    </div>
    <div class="plot">
      <svg viewBox="0 0 640 235" tabindex="0" role="group"
        [attr.aria-label]="label() + '. Use as setas para consultar os intervalos.'"
        (pointermove)="at($event)" (pointerleave)="index.set(null)" (focus)="index.set(0)" (blur)="index.set(null)"
        (keydown)="keyboard($event)" (click)="activate()">
        @for(tick of ticks();track tick.value) {
          <line x1="12" x2="572" [attr.y1]="tick.y" [attr.y2]="tick.y" class="axis-line"/>
          <text x="580" [attr.y]="tick.y+4">{{ display(tick.value) }}</text>
        }
        @for(tick of labels();track tick.index) {
          <text [attr.x]="tick.x" y="225" class="x-label">{{ tick.text }}</text>
        }
        @for(line of lines();track $index;let i=$index) {
          @for(segment of line;track $index) {
            @if(segment.length===1) {
              <circle [attr.cx]="segment[0].x" [attr.cy]="segment[0].y" r="3" [attr.fill]="colors[i]"/>
            } @else {
              @if (fill() && i===0) {
                <polygon [attr.points]="area(segment)" fill="var(--primary)" opacity=".08"/>
              }
              <polyline [attr.points]="coordinates(segment)" [attr.stroke]="colors[i]" fill="none"
                stroke-width="2.4" stroke-linecap="round" [attr.stroke-dasharray]="series()[i].dashed ? '6 4' : null"/>
            }
          }
        }
        @if(selected();as item) {
          <line [attr.x1]="item.x" [attr.x2]="item.x" y1="12" y2="203" class="marker-line"/>
          @for(point of item.values;track point.label;let i=$index) {
            @if(point.value!=null) {
              <circle [attr.cx]="item.x" [attr.cy]="y(point.value)" r="4" fill="var(--card)" [attr.stroke]="colors[i]" stroke-width="2"/>
            }
          }
        }
      </svg>
      @if(selected();as item) {
        <div class="trend-tooltip pix-tooltip" aria-live="polite" [style.left.%]="item.x / 640 * 64">
          <div class="pix-tooltip-heading"><strong>{{ label() }}</strong></div>
          @for(point of item.values;track point.label;let i=$index) {
            <div class="pix-tooltip-row">
              <span><i class="pix-tooltip-dot" [style.--series-color]="colors[i]"></i>{{ point.label }}</span>
              <strong>{{ display(point.value) }}</strong>
              @if (point.window;as window) { <small>{{ period.format(window.start) }} até {{ period.format(window.end) }}</small> }
              @if (point.count!=null) { <small>Amostra de {{ point.count }} itens</small> }
            </div>
          }
        </div>
      }
    </div>
  `,
  styles:[`
    :host{display:block;min-width:0}
    .trend-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin:10px 0;font-size:12px}
    .trend-legend i{display:inline-block;width:17px;margin-inline-end:5px;vertical-align:middle;border-top:2px solid var(--line-color)}
    .trend-legend i.dashed{border-top-style:dashed}
    .plot{position:relative}
    svg{display:block;width:100%;height:auto;min-height:128px;overflow:visible}
    svg text{fill:var(--text);font:12px "Segoe UI",sans-serif}
    .x-label{text-anchor:middle}
    .axis-line{stroke:var(--line);stroke-dasharray:4 4}
    .marker-line{stroke:var(--muted);stroke-dasharray:3 3}
    .trend-tooltip{top:0;max-width:min(100%,260px);width:max-content}
    .trend-tooltip .pix-tooltip-heading strong{min-width:0;overflow-wrap:anywhere}
    @media(max-width:600px){.trend-tooltip{left:auto!important;right:0}}
  `],
})
export class ReceivingTrend {
  readonly label=input.required<string>();
  readonly format=input<Format>('count');
  readonly windows=input.required<{start:string;end:string}[]>();
  readonly series=input.required<ReceivingTrendSeries[]>();
  readonly fill=input(false);
  readonly interactive=input(false);
  readonly activated=output<number>();
  protected readonly period=inject(PixPeriod);
  protected readonly colors=colors;
  protected readonly index=linkedSignal<number|null>(()=>{this.series();return null;});
  private readonly max=computed(()=>{
    if(this.format()==='rate') return 1;
    const peak=Math.max(1,...this.series().flatMap(line=>line.values).map(value=>value??0));
    const scale=10**Math.floor(Math.log10(peak/4));
    return Math.max(1,Math.ceil(peak/4/scale)*scale)*4;
  });
  protected readonly ticks=computed(()=>[0,1,2,3,4].map(n=>{
    const value=this.max()*n/4;
    return {value,y:this.y(value)};
  }));
  protected readonly labels=computed(()=>{
    const windows=this.windows();
    const size=Math.min(6,windows.length);
    const duration=Date.parse(windows.at(-1)?.end??'')-Date.parse(windows[0]?.start??'');
    const formatter=new Intl.DateTimeFormat('pt-BR',{timeZone:this.period.zone,
      ...(duration<=86400000?{hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'2-digit'})});
    return Array.from({length:size},(_,i)=>{
      const index=Math.round(i*(windows.length-1)/Math.max(1,size-1));
      return {index,x:Math.max(20,this.x(index)),text:formatter.format(new Date(windows[index].start))};
    });
  });
  protected readonly selected=computed(()=>{
    const index=this.index();
    if(index===null||!this.windows()[index]) return null;
    return {x:this.x(index),values:this.series().map(line=>({label:line.label,value:line.values[index],
      window:(line.windows??this.windows())[index],count:line.samples?.[index]}))};
  });
  protected readonly lines=computed(()=>this.series().map(line=>{
    const segments:{x:number;y:number}[][]=[];
    let segment:{x:number;y:number}[]=[];
    line.values.forEach((point,i)=>{
      if(point==null){if(segment.length)segments.push(segment);segment=[];}
      else segment.push({x:this.x(i),y:this.y(point)});
    });
    if(segment.length)segments.push(segment);
    return segments;
  }));
  private x(index:number){return 12+560*(this.windows().length===1?.5:index/Math.max(1,this.windows().length-1));}
  protected y(value:number){return 203-191*value/this.max();}
  protected coordinates(segment:{x:number;y:number}[]){return segment.map(point=>point.x+','+point.y).join(' ');}
  protected area(segment:{x:number;y:number}[]){return segment[0].x+',203 '+this.coordinates(segment)+' '+segment.at(-1)!.x+',203';}
  protected display(value:number|null|undefined){
    if(value==null)return 'Indisponível';
    if(this.format()==='currency')return formatBRL.format(value);
    if(this.format()==='time')return number.format(value/1000)+' s';
    if(this.format()==='ms')return number.format(value)+' ms';
    return this.format()==='rate'?percent.format(value):number.format(value);
  }
  protected at(event:PointerEvent){
    const bounds=(event.currentTarget as SVGElement).getBoundingClientRect();
    const relative=((event.clientX-bounds.left)/bounds.width*640-12)/560;
    this.index.set(Math.max(0,Math.min(this.windows().length-1,Math.round(relative*(this.windows().length-1)))));
  }
  protected keyboard(event:KeyboardEvent){
    if(this.interactive() && (event.key==='Enter' || event.key===' ')){event.preventDefault();this.activate();return;}
    if(event.key==='Escape'){this.index.set(null);return;}
    const last=this.windows().length-1;
    const current=this.index()??0;
    const target={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:last}[event.key];
    if(target===undefined)return;
    event.preventDefault();
    this.index.set(Math.max(0,Math.min(last,target)));
  }
  protected activate(){const index=this.index();if(this.interactive() && index!==null)this.activated.emit(index);}
}
