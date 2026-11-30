import { Component, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';

import { I18nService } from '../../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { WorkOrderPhoto } from '../../../../core/models';
import { WorkOrdersService } from '../../../../core/services/work-orders.service';

/** Descarga y muestra una foto adjunta a una OT usando la sesión autenticada. */
@Component({
  selector: 'app-ot-photo',
  imports: [TranslatePipe],
  template: `
    @if (src(); as url) {
      <figure class="overflow-hidden rounded-control border border-borde bg-fondo">
        <img
          [src]="url"
          [alt]="photo().original_name || ('ot.foto_de_la_ot' | translate: { v0: numeroOt() })"
          class="max-h-[45dvh] w-full object-contain" />
        @if (photo().original_name) {
          <figcaption class="border-t border-borde px-3 py-1.5 text-xs text-tinta-suave">
            {{ photo().original_name }}
          </figcaption>
        }
      </figure>
    } @else if (error()) {
      <p role="alert" class="rounded-control border border-borde px-3 py-2 text-sm text-peligro">{{ error() }}</p>
    } @else {
      <p role="status" class="rounded-control border border-borde px-3 py-2 text-sm text-tinta-suave">
        {{ 'ot.cargando_foto' | translate }}
      </p>
    }
  `,
})
export class OtPhotoComponent {
  private readonly workOrdersService = inject(WorkOrdersService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly i18n = inject(I18nService);

  readonly numeroOt = input.required<string>();
  readonly photo = input.required<WorkOrderPhoto>();

  protected readonly src = signal<SafeUrl | null>(null);
  protected readonly error = signal<string | null>(null);

  private objectUrl: string | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.revoke());

    effect((onCleanup) => {
      const numeroOt = this.numeroOt();
      const fotoId = this.photo().id;

      this.revoke();
      this.src.set(null);
      this.error.set(null);

      const sub = this.workOrdersService.photo(numeroOt, fotoId).subscribe({
        next: (blob) => {
          this.objectUrl = URL.createObjectURL(blob);
          this.src.set(this.sanitizer.bypassSecurityTrustUrl(this.objectUrl));
        },
        error: () => this.error.set(this.i18n.tr('ot.la_foto_ya_no')),
      });

      onCleanup(() => sub.unsubscribe());
    });
  }

  private revoke(): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}
