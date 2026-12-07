import { Component, inject, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly document = inject(DOCUMENT);
  protected readonly menuOpen = signal(false);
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
