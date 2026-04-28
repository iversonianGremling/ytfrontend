import { useNavigate, useParams } from 'react-router-dom'
import CategoryView from '../components/CategoryView'

export default function CategoryPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const catId = id ? Number(id) : NaN

  if (!Number.isFinite(catId)) {
    return <div className="page-container text-text-2 text-sm">Invalid category id</div>
  }

  return (
    <div className="page-container">
      <CategoryView
        key={catId}
        catId={catId}
        onBack={() => navigate('/library?tab=categories')}
        onRefresh={() => {}}
      />
    </div>
  )
}
