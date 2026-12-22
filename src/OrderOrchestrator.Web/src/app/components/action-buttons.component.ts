import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../services/api.service';
import { ToastService } from '../services/toast.service';
import { SignalRService } from '../services/signalr.service';
import { CreateOrderRequest, formatCurrencyBRL } from '../models';

@Component({
  selector: 'app-action-buttons',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="panel">
      <div class="panel-head">
        <div class="panel-title-group">
          <span class="panel-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
          </span>
          <h2>Despacho e simulações</h2>
        </div>

        <button
          type="button"
          class="btn btn-sm"
          (click)="toggleCustomForm()"
        >
          {{ showCustomForm() ? 'Fechar' : '+ Pedido manual' }}
        </button>
      </div>

      <div class="preset-grid">
        <button
          type="button"
          class="preset-btn"
          (click)="createPresetOrder('PROD-001', 'Ana Silva', 1, 250.00)"
          [disabled]="isLoading()"
        >
          <span class="preset-title">Teclado Mecânico</span>
          <span class="preset-meta tabular">1x PROD-001 · R$ 250,00</span>
        </button>

        <button
          type="button"
          class="preset-btn"
          (click)="createPresetOrder('PROD-002', 'Bruno Costa', 2, 240.00)"
          [disabled]="isLoading()"
        >
          <span class="preset-title">Mouse Gamer</span>
          <span class="preset-meta tabular">2x PROD-002 · R$ 240,00</span>
        </button>

        <button
          type="button"
          class="preset-btn danger"
          (click)="createPresetOrder('PROD-003', 'Carlos Eduardo', 999, 1498500.00)"
          [disabled]="isLoading()"
        >
          <span class="preset-title">Estouro de estoque</span>
          <span class="preset-meta tabular">999x PROD-003 · Rejeição</span>
        </button>

        <button
          type="button"
          class="preset-btn"
          (click)="executeBurst()"
          [disabled]="isLoading()"
        >
          <span class="preset-title">Rajada (5 pedidos)</span>
          <span class="preset-meta">Envio consecutivo na fila</span>
        </button>

        <button
          type="button"
          class="preset-btn wide"
          (click)="resetInventory()"
          [disabled]="isLoading()"
        >
          <span class="preset-title">Restaurar estoque inicial</span>
          <span class="preset-meta tabular">100 / 50 / 30 un</span>
        </button>
      </div>

      @if (showCustomForm()) {
        <form class="custom-form" (ngSubmit)="submitCustomOrder()">
          <div class="form-grid">
            <div class="field field-full">
              <label for="custom-customer">Cliente</label>
              <input
                id="custom-customer"
                name="customCustomer"
                type="text"
                class="input"
                [(ngModel)]="customCustomer"
                placeholder="Ex.: Mercado Central"
                required
              />
            </div>

            <div class="field">
              <label for="custom-product">Produto</label>
              <select
                id="custom-product"
                name="customProduct"
                class="input"
                [(ngModel)]="customProduct"
                (change)="calculateTotal()"
              >
                <option value="PROD-001">PROD-001 · Teclado (R$ 250)</option>
                <option value="PROD-002">PROD-002 · Mouse (R$ 120)</option>
                <option value="PROD-003">PROD-003 · Monitor (R$ 1.500)</option>
              </select>
            </div>

            <div class="field">
              <label for="custom-qty">Quantidade</label>
              <input
                id="custom-qty"
                name="customQuantity"
                type="number"
                min="1"
                class="input tabular"
                [(ngModel)]="customQuantity"
                (input)="calculateTotal()"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            class="btn btn-primary"
            [disabled]="isLoading() || !customCustomer.trim() || customQuantity <= 0"
          >
            Enviar pedido ({{ formatBRL(customTotal) }})
          </button>
        </form>
      }

      <div class="divider-block">
        <div class="subhead-row">
          <h3>Sequência 10 → 7 → 7</h3>
          @if (transientFaultArmed() || postCommitArmed()) {
            <span class="badge badge-amber">
              {{ transientFaultArmed() ? 'Falha DB armada' : 'Queda pós-commit armada' }}
            </span>
          }
        </div>

        <div class="steps-grid">
          <button
            type="button"
            class="step-btn"
            (click)="setupScenario10()"
            [disabled]="isLoading()"
          >
            <span class="step-num">1</span>
            <span class="step-copy">
              <span class="step-title">Preparar saldo 10</span>
              <span class="step-hint">PROD-001 = 10 un</span>
            </span>
          </button>

          <button
            type="button"
            class="step-btn"
            [class.armed]="transientFaultArmed()"
            (click)="triggerTransientFault()"
            [disabled]="isLoading()"
          >
            <span class="step-num">2</span>
            <span class="step-copy">
              <span class="step-title">Injetar falha no banco</span>
              <span class="step-hint">Erro na 1ª tentativa</span>
            </span>
          </button>

          <button
            type="button"
            class="step-btn"
            (click)="createPresetOrder('PROD-001', 'Distribuidora Horizonte', 3, 750.00)"
            [disabled]="isLoading()"
          >
            <span class="step-num">3</span>
            <span class="step-copy">
              <span class="step-title">Pedir 3 unidades</span>
              <span class="step-hint">API aceita · saldo fica 10</span>
            </span>
          </button>

          <button
            type="button"
            class="step-btn"
            (click)="releaseFault()"
            [disabled]="isLoading()"
          >
            <span class="step-num">4</span>
            <span class="step-copy">
              <span class="step-title">Liberar banco</span>
              <span class="step-hint">Reprocessa · saldo vira 7</span>
            </span>
          </button>

          <button
            type="button"
            class="step-btn"
            [class.armed]="postCommitArmed()"
            (click)="triggerPostCommitCrash()"
            [disabled]="isLoading()"
          >
            <span class="step-num">5</span>
            <span class="step-copy">
              <span class="step-title">Queda pós-commit</span>
              <span class="step-hint">Reentrega · mantém 7</span>
            </span>
          </button>
        </div>

        @if (lastFaultNote(); as fault) {
          <div class="fault-note mono">{{ fault }}</div>
        }
      </div>
    </div>
  `
})
export class ActionButtonsComponent {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly signalR = inject(SignalRService);

  readonly isLoading = signal<boolean>(false);
  readonly showCustomForm = signal<boolean>(false);

  readonly transientFaultArmed = computed(() =>
    Boolean(this.signalR.demoStatus()?.simulationState?.failTransientDbOnFirstAttempt)
  );
  readonly postCommitArmed = computed(() =>
    Boolean(this.signalR.demoStatus()?.simulationState?.simulatePostCommitCrash)
  );
  readonly lastFaultNote = computed(() =>
    this.signalR.demoStatus()?.simulationState?.lastFaultTriggered || null
  );

  customCustomer = 'Distribuidora Horizonte';
  customProduct = 'PROD-001';
  customQuantity = 1;
  customTotal = 250.00;

  formatBRL(value: number): string {
    return formatCurrencyBRL(value);
  }

  toggleCustomForm(): void {
    this.showCustomForm.update(v => !v);
  }

  calculateTotal(): void {
    let unitPrice = 250.00;
    if (this.customProduct === 'PROD-002') unitPrice = 120.00;
    if (this.customProduct === 'PROD-003') unitPrice = 1500.00;
    this.customTotal = unitPrice * (this.customQuantity || 1);
  }

  createPresetOrder(productId: string, customer: string, qty: number, total: number): void {
    this.sendOrder({
      customerName: customer,
      productId,
      quantity: qty,
      totalAmount: total
    });
  }

  submitCustomOrder(): void {
    this.sendOrder({
      customerName: this.customCustomer,
      productId: this.customProduct,
      quantity: this.customQuantity,
      totalAmount: this.customTotal
    });
  }

  private sendOrder(req: CreateOrderRequest): void {
    this.isLoading.set(true);
    this.api.createOrder(req).subscribe({
      next: (res) => {
        this.isLoading.set(false);
        if (res?.orderId) {
          this.signalR.selectOrder(res.orderId);
        }
        this.signalR.demoStatusTrigger.update(v => v + 1);
      },
      error: (err) => {
        this.isLoading.set(false);
        this.toast.error('Erro ao criar pedido', err.error?.error || err.message || 'Falha ao conectar à API.');
      }
    });
  }

  async executeBurst(): Promise<void> {
    this.isLoading.set(true);
    this.toast.info('Rajada iniciada', 'Enviando 5 pedidos consecutivos.');

    const customers = ['Lucas Mendes', 'Mariana Souza', 'Rafael Lima', 'Juliana Alves', 'Pedro Rocha'];
    const products = ['PROD-001', 'PROD-002', 'PROD-001', 'PROD-002', 'PROD-003'];
    const quantities = [1, 2, 1, 1, 1];
    const prices = [250, 240, 250, 120, 1500];

    for (let i = 0; i < 5; i++) {
      this.api.createOrder({
        customerName: customers[i],
        productId: products[i],
        quantity: quantities[i],
        totalAmount: prices[i]
      }).subscribe({
        error: (e) => console.error('Erro na rajada:', e)
      });
      await new Promise(r => setTimeout(r, 350));
    }

    this.isLoading.set(false);
  }

  resetInventory(): void {
    this.isLoading.set(true);
    this.api.resetInventory().subscribe({
      next: () => {
        this.isLoading.set(false);
        this.signalR.inventoryEventTrigger.update(v => v + 1);
        this.signalR.demoStatusTrigger.update(v => v + 1);
        this.toast.success('Estoque restaurado', 'Saldos redefinidos para 100, 50 e 30 unidades.');
      },
      error: (err) => {
        this.isLoading.set(false);
        this.toast.error('Erro ao restaurar estoque', err.message);
      }
    });
  }

  setupScenario10(): void {
    this.isLoading.set(true);
    this.api.resetScenario().subscribe({
      next: () => {
        this.isLoading.set(false);
        this.signalR.inventoryEventTrigger.update(v => v + 1);
        this.signalR.demoStatusTrigger.update(v => v + 1);
        this.toast.info('Cenário preparado', 'PROD-001 definido com 10 unidades.');
      },
      error: (err) => {
        this.isLoading.set(false);
        this.toast.error('Erro ao preparar cenário', err.message);
      }
    });
  }

  triggerTransientFault(): void {
    this.isLoading.set(true);
    this.api.toggleTransientDbFault(true).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.signalR.demoStatusTrigger.update(v => v + 1);
        this.toast.warning('Falha de banco armada', 'A tentativa 1 falhará antes do commit.');
      },
      error: (err) => {
        this.isLoading.set(false);
        this.toast.error('Erro ao ativar falha', err.message);
      }
    });
  }

  releaseFault(): void {
    this.isLoading.set(true);
    this.api.toggleTransientDbFault(false).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.signalR.demoStatusTrigger.update(v => v + 1);
        this.toast.success('Banco liberado', 'A fila concluirá o reprocessamento.');
      },
      error: (err) => {
        this.isLoading.set(false);
        this.toast.error('Erro ao liberar falha', err.message);
      }
    });
  }

  triggerPostCommitCrash(): void {
    this.isLoading.set(true);
    this.api.togglePostCommitCrash(true).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.signalR.demoStatusTrigger.update(v => v + 1);
        this.toast.warning('Queda pós-commit armada', 'O próximo pedido simulará NACK após commit.');
      },
      error: (err) => {
        this.isLoading.set(false);
        this.toast.error('Erro ao armar queda', err.message);
      }
    });
  }
}
