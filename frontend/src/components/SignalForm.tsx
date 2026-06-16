import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createSignal,
  extractApiErrors,
  type CreateSignalPayload,
} from '../api/client';
import {
  signalFormSchema,
  type SignalFormValues,
} from '../schema/signal.schema';

/** Format a Date as a `datetime-local` value (local time, minute precision). */
function toLocalInput(d: Date): string {
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 16);
}

export function SignalForm() {
  const queryClient = useQueryClient();
  const [apiErrors, setApiErrors] = useState<string[]>([]);

  const defaults = useMemo<SignalFormValues>(() => {
    const now = new Date();
    const inDay = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return {
      symbol: '',
      direction: 'BUY',
      entryPrice: '',
      stopLoss: '',
      targetPrice: '',
      entryTime: toLocalInput(now),
      expiryTime: toLocalInput(inDay),
    };
  }, []);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<SignalFormValues>({
    resolver: zodResolver(signalFormSchema),
    defaultValues: defaults,
    mode: 'onBlur',
  });

  const direction = watch('direction');

  const mutation = useMutation({
    mutationFn: (payload: CreateSignalPayload) => createSignal(payload),
    onSuccess: async () => {
      setApiErrors([]);
      await queryClient.invalidateQueries({ queryKey: ['signals'] });
      reset({ ...defaults });
    },
    onError: (err) => setApiErrors(extractApiErrors(err)),
  });

  const onSubmit = (values: SignalFormValues) => {
    setApiErrors([]);
    mutation.mutate({
      symbol: values.symbol.trim().toUpperCase(),
      direction: values.direction,
      entryPrice: values.entryPrice.trim(),
      stopLoss: values.stopLoss.trim(),
      targetPrice: values.targetPrice.trim(),
      // datetime-local is local time -> convert to ISO-8601 UTC for the API.
      entryTime: new Date(values.entryTime).toISOString(),
      expiryTime: new Date(values.expiryTime).toISOString(),
    });
  };

  return (
    <form className="card form" onSubmit={handleSubmit(onSubmit)} noValidate>
      <h2>New Signal</h2>

      {apiErrors.length > 0 && (
        <div className="banner banner--error">
          <strong>Could not create signal</strong>
          <ul>
            {apiErrors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="field">
        <label htmlFor="symbol">Pair</label>
        <input
          id="symbol"
          placeholder="BTCUSDT"
          autoComplete="off"
          {...register('symbol')}
          onChange={(e) =>
            setValue('symbol', e.target.value.toUpperCase(), {
              shouldValidate: false,
            })
          }
        />
        {errors.symbol && <p className="error">{errors.symbol.message}</p>}
      </div>

      <div className="field">
        <label>Direction</label>
        <div className="toggle">
          <button
            type="button"
            className={direction === 'BUY' ? 'active buy' : ''}
            onClick={() => setValue('direction', 'BUY')}
          >
            BUY
          </button>
          <button
            type="button"
            className={direction === 'SELL' ? 'active sell' : ''}
            onClick={() => setValue('direction', 'SELL')}
          >
            SELL
          </button>
        </div>
      </div>

      <div className="grid-3">
        <div className="field">
          <label htmlFor="entryPrice">Entry price</label>
          <input id="entryPrice" inputMode="decimal" {...register('entryPrice')} />
          {errors.entryPrice && (
            <p className="error">{errors.entryPrice.message}</p>
          )}
        </div>
        <div className="field">
          <label htmlFor="stopLoss">Stop loss</label>
          <input id="stopLoss" inputMode="decimal" {...register('stopLoss')} />
          {errors.stopLoss && (
            <p className="error">{errors.stopLoss.message}</p>
          )}
        </div>
        <div className="field">
          <label htmlFor="targetPrice">Target price</label>
          <input
            id="targetPrice"
            inputMode="decimal"
            {...register('targetPrice')}
          />
          {errors.targetPrice && (
            <p className="error">{errors.targetPrice.message}</p>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="field">
          <label htmlFor="entryTime">Entry time</label>
          <input
            id="entryTime"
            type="datetime-local"
            {...register('entryTime')}
          />
          {errors.entryTime && (
            <p className="error">{errors.entryTime.message}</p>
          )}
        </div>
        <div className="field">
          <label htmlFor="expiryTime">Expiry time</label>
          <input
            id="expiryTime"
            type="datetime-local"
            {...register('expiryTime')}
          />
          {errors.expiryTime && (
            <p className="error">{errors.expiryTime.message}</p>
          )}
        </div>
      </div>

      <button className="submit" type="submit" disabled={mutation.isPending}>
        {mutation.isPending ? 'Creating…' : 'Create signal'}
      </button>
    </form>
  );
}
