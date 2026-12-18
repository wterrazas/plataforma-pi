import { PixPeriod } from './pix-period';
import { Component, inject, signal } from '@angular/core';
import { DemoAccess, profiles, Profile } from './access';
import { DOCUMENT } from '@angular/common';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly pixPeriod = inject(PixPeriod);
  private readonly document = inject(DOCUMENT);
  protected readonly menuOpen = signal(false);
  protected readonly access = inject(DemoAccess);
  protected readonly profiles = profiles;
  private readonly router = inject(Router);
  protected readonly sections: {title:string; items:{path:string; title:string; icon:string; independentPeriod?:boolean}[]}[] = [
    { title: 'Visão geral', items: [
      { path: '/', title: 'Pagamentos', icon: 'bi-speedometer2', independentPeriod: true },
      { path: '/recebimentos/principal', title: 'Recebimentos - Canal Principal', icon: 'bi-speedometer2', independentPeriod: true },
      { path: '/recebimentos/secundario', title: 'Recebimentos - Canal Secundário', icon: 'bi-speedometer2', independentPeriod: true },
    ] },
    { title: 'Operações Pix', items: [
      { path: '/transacoes', title: 'Transações', icon: 'bi-arrow-left-right', independentPeriod: true },
      { path: '/integracoes', title: 'Integrações', icon: 'bi-activity', independentPeriod: true },
    ] },
    { title: 'Risco e segurança', items: [
      { path: '/fraudes', title: 'Fraudes e regras', icon: 'bi-shield-exclamation' },
    ] },
    { title: 'Gestão', items: [
      { path: '/relatorios', title: 'Relatórios', icon: 'bi-file-earmark-bar-graph' },
      { path: '/ingestao', title: 'Coleta de logs Pix', icon: 'bi-activity', independentPeriod: true },
    ] },
  ];

  protected searchTransactions(event: SubmitEvent, search: HTMLInputElement): void {
    event.preventDefault();
    const query = search.value.trim();
    void this.router.navigate(['/transacoes'], { queryParams: query ? { busca: query } : {} });
  }

  protected selectProfile(value: string): void {
    const profile = profiles.find((entry): entry is Profile => entry === value);
    if (profile) this.access.profile.set(profile);
  }

  protected readonly dark = signal(false);

  protected focusContent(event: MouseEvent): void {
    event.preventDefault();
    this.document.getElementById('conteudo')?.focus();
  }

  protected theme(): void {
    const enabled = !this.dark();
    this.dark.set(enabled);
    this.document.body.classList.toggle('dark', enabled);
  }
}
