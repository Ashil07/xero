import type { ReactNode } from "react";
import type { DraftField, DraftResult, SettingsDraft } from "@/lib/settings-draft";
import type { ShopOptions } from "@/lib/shop-options";

type Props = {
  draft: SettingsDraft;
  result: DraftResult;
  options: ShopOptions;
  onChange: (changes: Partial<SettingsDraft>) => void;
};

export function Settings({ draft, result, options, onChange }: Props) {
  const errorFor = (field: DraftField) => (!result.ok && result.field === field ? result.error : null);
  const hasColour = options.colour.single || options.colour.double;
  const hasBoth = options.bw.double || options.colour.double;
  // A choice stays visible while it is chosen, so the customer can see what to change.
  const showColour = hasColour || draft.colourMode !== "bw";
  const showBoth = hasBoth || draft.sides !== "single";
  const showSome = options.bw.single || options.colour.single || draft.sides === "some";
  const copies = Number(draft.copies);

  return (
    <section className="border-t border-rule px-5 py-6" aria-labelledby="settings-heading">
      <h2 id="settings-heading" className="text-xl font-bold">How to print</h2>
      <div className="mt-4 space-y-6">
        <Choice
          name="colourMode"
          legend="Colour"
          value={draft.colourMode}
          onChange={(colourMode) => onChange({ colourMode })}
          choices={
            showColour
              ? [["bw", "Black and white"], ["colour", "Colour"], ["selected", "Some pages"]]
              : [["bw", "Black and white"]]
          }
          note={showColour ? null : "Colour is not available right now."}
          error={draft.colourMode === "selected" ? null : errorFor("colour")}
        >
          {draft.colourMode === "selected" && (
            <TextField
              id="colour-pages"
              label="Pages in colour"
              hint="For example 1, 4-6"
              value={draft.colourPages}
              onChange={(colourPages) => onChange({ colourPages })}
              error={errorFor("colour")}
            />
          )}
        </Choice>

        {showBoth && (
          <Choice
            name="sides"
            legend="Sides of the paper"
            value={draft.sides}
            onChange={(sides) => onChange({ sides })}
            choices={
              showSome
                ? [["single", "One side"], ["double", "Both sides"], ["some", "Some pages on one side"]]
                : [["single", "One side"], ["double", "Both sides"]]
            }
            error={draft.sides === "some" ? null : errorFor("sides")}
          >
            {draft.sides === "some" && (
              <TextField
                id="one-side-pages"
                label="Pages on one side only"
                hint="For example 1 for a cover page. The rest print on both sides."
                value={draft.oneSidePages}
                onChange={(oneSidePages) => onChange({ oneSidePages })}
                error={errorFor("sides")}
              />
            )}
          </Choice>
        )}

        <Choice
          name="pagesPerSide"
          legend="Pages on each side"
          value={draft.pagesPerSide}
          onChange={(pagesPerSide) => onChange({ pagesPerSide })}
          choices={[[1, "1"], [2, "2"], [4, "4"]]}
        />

        <div>
          <label htmlFor="copies" className="font-semibold">Copies</label>
          <div className="mt-2 flex w-fit rounded-md border-2 border-quiet">
            <Step label="One copy less" sign="−" disabled={!(copies > 1)} onClick={() => onChange({ copies: String(copies - 1) })} />
            <input
              id="copies"
              inputMode="numeric"
              autoComplete="off"
              value={draft.copies}
              onChange={(event) => onChange({ copies: event.target.value })}
              aria-invalid={errorFor("copies") !== null}
              aria-describedby="copies-error"
              className="w-16 border-x-2 border-quiet text-center text-lg font-semibold tabular-nums"
            />
            <Step label="One copy more" sign="+" disabled={copies >= 100} onClick={() => onChange({ copies: String((copies || 0) + 1) })} />
          </div>
          <Message id="copies-error" text={errorFor("copies")} />
        </div>

        <TextField
          id="page-range"
          label="Pages to print"
          hint="Leave empty for all pages, or write 1-3, 7"
          value={draft.pageRange}
          onChange={(pageRange) => onChange({ pageRange })}
          error={errorFor("pageRange")}
        />

        <Choice
          name="rotate"
          legend="Turn pages"
          value={draft.rotate}
          onChange={(rotate) => onChange({ rotate })}
          choices={[[0, "No"], [90, "Right"], [180, "Upside down"], [270, "Left"]]}
        />

        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={draft.marginCode}
            onChange={(event) => onChange({ marginCode: event.target.checked })}
            className="mt-0.5 size-6 shrink-0 accent-board"
          />
          <span>
            <span className="font-semibold">Print my pickup code on my papers</span>
            <span className="block text-sm text-quiet">
              {draft.marginCode
                ? "A small code at the bottom of each page helps the shop find your papers. If you pay online, they can print before you arrive."
                : "Nothing extra is printed. If you pay online, your papers print when the shop accepts your order at the counter."}
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}

function Choice<T extends string | number>(props: {
  name: string;
  legend: string;
  value: T;
  choices: [T, string][];
  onChange: (value: T) => void;
  note?: string | null;
  error?: string | null;
  children?: ReactNode;
}) {
  const { name, legend, value, choices, onChange, note, error, children } = props;
  return (
    <fieldset aria-describedby={`${name}-error`}>
      <legend className="font-semibold">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {choices.map(([choice, label]) => (
          <label
            key={choice}
            className="flex min-h-12 min-w-14 flex-auto cursor-pointer items-center justify-center rounded-md border-2 border-quiet px-2 text-center font-semibold has-checked:border-board has-checked:bg-board has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-board"
          >
            <input type="radio" name={name} checked={value === choice} onChange={() => onChange(choice)} className="sr-only" />
            {label}
          </label>
        ))}
      </div>
      {note && <p className="mt-1 text-sm text-quiet">{note}</p>}
      <Message id={`${name}-error`} text={error ?? null} />
      {children}
    </fieldset>
  );
}

function TextField(props: { id: string; label: string; hint: string; value: string; onChange: (value: string) => void; error: string | null }) {
  const { id, label, hint, value, onChange, error } = props;
  return (
    <div className="mt-3">
      <label htmlFor={id} className="font-semibold">{label}</label>
      <p id={`${id}-hint`} className="text-sm text-quiet">{hint}</p>
      <input
        id={id}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error !== null}
        aria-describedby={`${id}-hint ${id}-error`}
        className="mt-1 min-h-12 w-full rounded-md border-2 border-quiet px-3 text-lg aria-invalid:border-bad"
      />
      <Message id={`${id}-error`} text={error} />
    </div>
  );
}

function Step({ label, sign, disabled, onClick }: { label: string; sign: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="size-12 text-2xl font-semibold disabled:text-rule">
      {sign}
    </button>
  );
}

function Message({ id, text }: { id: string; text: string | null }) {
  return (
    <p id={id} role="status" className="text-sm font-medium text-bad">
      {text}
    </p>
  );
}
