import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SignalRService } from '../services/signalr.service';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [CommonModule],
  template: `
    <header class="site-header">
      <div class="container-width site-header-inner">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
              <path d="m3.3 7 8.7 5 8.7-5" />
              <path d="M12 22V12" />
            </svg>
          </span>
          <span>Pedidos e Baixa de Estoque</span>
        </div>

        <div class="header-meta">
          <span
            class="live-pill"
            [class.connected]="signalR.connectionStatus() === 'connected'"
            [class.connecting]="signalR.connectionStatus() === 'connecting'"
            [class.disconnected]="signalR.connectionStatus() === 'disconnected'"
          >
            <span class="live-dot" aria-hidden="true"></span>
            @switch (signalR.connectionStatus()) {
              @case ('connected') { <span>Tempo real</span> }
              @case ('connecting') { <span>Conectando</span> }
              @default { <span>Offline</span> }
            }
          </span>

          <nav class="header-links" aria-label="Serviços locais">
            <a class="header-link" [href]="swaggerUrl" target="_blank" rel="noopener">
              <span>Swagger</span>
              <span aria-hidden="true">↗</span>
            </a>
            <a class="header-link" href="http://localhost:15672" target="_blank" rel="noopener">
              <span>RabbitMQ</span>
              <span aria-hidden="true">↗</span>
            </a>
            <a class="header-link" href="http://localhost:16686" target="_blank" rel="noopener">
              <span>Jaeger</span>
              <span aria-hidden="true">↗</span>
            </a>
          </nav>
        </div>
      </div>
    </header>
  `
})
export class HeaderComponent {
  readonly signalR = inject(SignalRService);

  get swaggerUrl(): string {
    if (typeof window !== 'undefined' && window.location.origin) {
      if (window.location.port !== '4200' && window.location.port !== '') {
        return `${window.location.origin}/swagger`;
      }
    }
    return 'http://localhost:5000/swagger';
  }
}
