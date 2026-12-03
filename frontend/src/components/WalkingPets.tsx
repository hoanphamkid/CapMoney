import { WALKING_PETS } from '../constants/appearance';
import { useAppTheme } from '../contexts/ThemeContext';
import './walking-pets.css';

export function WalkingPets({ track = 'screen' }: { track?: 'screen' | 'calendar' }) {
  const { walkingPets } = useAppTheme();
  if (walkingPets === 'off') return null;
  const pets = walkingPets === 'all' ? WALKING_PETS.map(pet => pet.id) : walkingPets === 'both' ? ['cat', 'dog'] : [walkingPets];

  return (
    <div className="cm-pet-walkway" data-track={track} aria-hidden="true">
      {pets.map(pet => (
        <div className="cm-pet-route" data-pet={pet} key={pet}>
          <div className="cm-pet-turn">
            <PetFigure />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PetFigure() {
  return (
    <span className="cm-pet-figure" aria-hidden="true">
      <span className="cm-pet-tail" />
      <span className="cm-pet-legs"><i /><i /><i /><i /></span>
      <span className="cm-pet-body" />
      <span className="cm-pet-head"><i /><i /></span>
    </span>
  );
}
