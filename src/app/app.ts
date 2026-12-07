import { Component, inject, signal } from '@angular/core';
import { DemoAccess, profiles, workspaces, Profile } from './access';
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
  protected readonly access = inject(DemoAccess);
  protected readonly profiles = profiles;
  protected readonly workspaces = workspaces;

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
