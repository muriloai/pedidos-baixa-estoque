import { Component, OnInit, inject, signal, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ApiService } from '../services/api.service';
import { SignalRService } from '../services/signalr.service';
import { Inventory } from '../models';

@Component({
  selector: 'app-inventory-cards',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title-group">
          <span class="panel-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" />
              <path d="m3 9 2.45-4.9A2 2 0 0 1 7.24 3h9.52a2 2 0 0 1 1.8 1.1L21 9" />
              <path d="M12 3v6" />
            </svg>
          </span>
          <h2>Estoque em depósito</h2>
        </div>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          (click)="loadInventory()"
          title="Recarregar saldos"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
            <path d="M8 16H3v5" />
          </svg>
          <span>Atualizar</span>
        </button>
      </div>

      <div class="inventory-grid">
        @for (item of inventoryList(); track item.id) {
          <article class="sku-card">
            <div class="sku-top">
              <span class="sku-code mono">{{ item.productId }}</span>
              <span
                class="badge"
                [class.badge-teal]="item.availableQuantity > 20"
                [class.badge-amber]="item.availableQuantity > 0 && item.availableQuantity <= 20"
                [class.badge-crimson]="item.availableQuantity === 0"
              >
                {{ item.availableQuantity > 20 ? 'Disponível' : (item.availableQuantity > 0 ? 'Estoque baixo' : 'Esgotado') }}
              </span>
            </div>

            <div class="sku-name">{{ item.productName }}</div>

            <div>
              <div class="sku-metrics">
                <span class="sku-qty mono tabular">{{ item.availableQuantity }}</span>
                <span class="sku-cap tabular">de {{ getMaxCapacity(item.productId) }} un</span>
              </div>
              <div class="meter" role="progressbar" [attr.aria-valuenow]="item.availableQuantity" aria-valuemin="0" [attr.aria-valuemax]="getMaxCapacity(item.productId)">
                <div
                  class="meter-fill"
                  [class.teal]="item.availableQuantity > 20"
                  [class.amber]="item.availableQuantity > 0 && item.availableQuantity <= 20"
                  [class.crimson]="item.availableQuantity === 0"
                  [style.width.%]="getPercentage(item.availableQuantity, getMaxCapacity(item.productId))"
                ></div>
              </div>
            </div>
          </article>
        } @empty {
          <div class="empty-state" style="grid-column: 1 / -1;">
            Nenhum item carregado. Verifique se a API está ativa em localhost:5000.
          </div>
        }
      </div>
    </div>
  `
})
export class InventoryCardsComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly signalR = inject(SignalRService);

  readonly inventoryList = signal<Inventory[]>([]);

  constructor() {
    effect(() => {
      this.signalR.inventoryEventTrigger();
      this.loadInventory();
    });
  }

  ngOnInit(): void {
    this.loadInventory();
  }

  loadInventory(): void {
    this.api.getInventory().subscribe({
      next: (data) => {
        const sorted = [...data].sort((a, b) => a.productId.localeCompare(b.productId));
        this.inventoryList.set(sorted);
      },
      error: (e) => console.error('Erro ao carregar estoque:', e)
    });
  }

  getMaxCapacity(productId: string): number {
    switch (productId) {
      case 'PROD-001': return 100;
      case 'PROD-002': return 50;
      case 'PROD-003': return 30;
      default: return 100;
    }
  }

  getPercentage(qty: number, max: number): number {
    if (max <= 0) return 0;
    const p = (qty / max) * 100;
    return Math.min(Math.max(p, 0), 100);
  }
}
