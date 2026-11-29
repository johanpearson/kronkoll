// Anpassa Översikt (KK-61-A): varje kort slås av och på och flyttas med knapparna upp och ner, eller genom att dras på plats. Ändringarna gäller
// direkt och sparas i inställningarna, så att de följer med till andra enheter. Knapparna finns så att det går att göra utan dra-och-släpp.
import { moveCard, moveCardTo, setCardVisible, type CardSetting, type OverviewCardId } from "@kronkoll/domain";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useState } from "react";
import { IconButton } from "../ui/Button.tsx";
import { Sheet } from "../ui/Modal.tsx";
import { Switch } from "../ui/Switch.tsx";
import { BUILT_CARDS, CARD_TITLES } from "./cards.ts";

export function Customize(props: { open: boolean; cards: readonly CardSetting[]; error: boolean; onChange: (cards: CardSetting[]) => void; onClose: () => void }) {
  const [dragged, setDragged] = useState<OverviewCardId | null>(null);
  const shown = props.cards.filter((c) => BUILT_CARDS.has(c.id));
  // Flytten görs i hela listan, men knapparna går förbi kort som inte syns här.
  const step = (id: OverviewCardId, direction: -1 | 1) => {
    const index = shown.findIndex((c) => c.id === id);
    const neighbour = shown[index + direction];
    if (!neighbour) return;
    let next = props.cards.slice();
    const distance = Math.abs(props.cards.findIndex((c) => c.id === neighbour.id) - props.cards.findIndex((c) => c.id === id));
    for (let i = 0; i < distance; i++) next = moveCard(next, id, direction);
    props.onChange(next);
  };
  return (
    <Sheet open={props.open} title="Anpassa översikten" onClose={props.onClose}>
      <p className="ui-body">Välj vilka kort som visas under saldot och i vilken ordning. Ändringarna sparas direkt och gäller på alla dina enheter.</p>
      {props.error && <p role="alert">Det gick inte att spara. Försök igen.</p>}
      <ul className="ui-list" aria-label="Kort">
        {shown.map((card, i) => (
          <li
            key={card.id}
            className="ui-customize-row"
            draggable
            onDragStart={() => {
              setDragged(card.id);
            }}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const target = props.cards.findIndex((c) => c.id === card.id);
              if (dragged !== null && dragged !== card.id) props.onChange(moveCardTo(props.cards, dragged, target));
              setDragged(null);
            }}
            onDragEnd={() => {
              setDragged(null);
            }}
          >
            <GripVertical className="ui-customize-grip" aria-hidden="true" size={18} />
            <Switch
              checked={card.visible}
              onChange={(visible) => {
                props.onChange(setCardVisible(props.cards, card.id, visible));
              }}
            >
              {CARD_TITLES[card.id]}
            </Switch>
            <IconButton
              label={`Flytta ${CARD_TITLES[card.id]} upp`}
              icon={ArrowUp}
              disabled={i === 0}
              onClick={() => {
                step(card.id, -1);
              }}
            />
            <IconButton
              label={`Flytta ${CARD_TITLES[card.id]} ned`}
              icon={ArrowDown}
              disabled={i === shown.length - 1}
              onClick={() => {
                step(card.id, 1);
              }}
            />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
