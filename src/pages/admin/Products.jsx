import { useEffect, useState } from 'react'
import { Plus, Edit2, Trash2, ToggleLeft, ToggleRight, AlertTriangle, QrCode, History } from 'lucide-react'
import StockHistory from '../../components/admin/StockHistory'
import { Link } from 'react-router-dom'
import AdminLayout from '../../components/admin/AdminLayout'
import Modal from '../../components/ui/Modal'
import Badge from '../../components/ui/Badge'
import ProductForm from '../../components/admin/ProductForm'
import { useAllProducts } from '../../hooks/useProducts'
import { supabase } from '../../lib/supabase'
import { formatZAR } from '../../utils/formatCurrency'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import BrandLogo from '../../components/ui/BrandLogo'
import { adminTitle, IN_STORE } from '../../tenant'

export default function Products() {
  const { data: products, isLoading, isError, refetch } = useAllProducts()
  const [modalOpen, setModalOpen] = useState(false)
  const [editProduct, setEditProduct] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [historyProduct, setHistoryProduct] = useState(null)
  const queryClient = useQueryClient()

  useEffect(() => {
    document.title = adminTitle('Products')
  }, [])

  const handleToggleAvailable = async (product) => {
    try {
      // RLS refuses by matching no rows (no error), so check a row came back.
      const { data, error } = await supabase.from('products')
        .update({ is_available: !product.is_available }).eq('id', product.id).select('id')
      if (error || !data?.length) throw error ?? new Error('Not allowed')
      queryClient.invalidateQueries({ queryKey: ['products'] })
    } catch {
      toast.error('Failed to update product')
    }
  }

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this product? This cannot be undone.')) return
    setDeletingId(id)
    try {
      const { data, error } = await supabase.from('products').delete().eq('id', id).select('id')
      if (error || !data?.length) throw error ?? new Error('Not allowed')
      queryClient.invalidateQueries({ queryKey: ['products'] })
      toast.success('Product deleted')
    } catch {
      toast.error('Delete failed')
    } finally {
      setDeletingId(null)
    }
  }

  const openAdd = () => { setEditProduct(null); setModalOpen(true) }
  const openEdit = (product) => { setEditProduct(product); setModalOpen(true) }

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="font-heading text-3xl font-bold text-white">Products</h1>
          <p className="text-muted text-sm mt-1">{products?.length || 0} total products</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {IN_STORE && (
            <Link to="/admin/labels" className="btn-outline flex items-center gap-2 text-sm min-h-11 px-4">
              <QrCode size={16} aria-hidden="true" /> Print QR labels
            </Link>
          )}
          <button onClick={openAdd} className="btn-gold flex items-center gap-2 text-sm">
            <Plus size={16} /> Add Product
          </button>
        </div>
      </div>

      <div className="bg-surface border border-border rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-muted">Loading...</div>
        ) : isError ? (
          <div className="p-10 text-center">
            <AlertTriangle size={28} className="text-red-400 mx-auto mb-3" />
            <p className="text-white text-sm mb-5">
              Couldn't load products. Please check your connection and try again.
            </p>
            <button onClick={() => refetch()} className="btn-gold text-sm">
              Retry
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-muted uppercase tracking-widest text-xs">
                  <th className="p-4 text-left font-medium">Product</th>
                  <th className="p-4 text-left font-medium">Category</th>
                  <th className="p-4 text-right font-medium">Price</th>
                  <th className="p-4 text-right font-medium">Stock</th>
                  <th className="p-4 text-center font-medium">Available</th>
                  <th className="p-4 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {products?.map(product => (
                  <tr key={product.id} className="hover:bg-border/20 transition-colors">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-background overflow-hidden flex-shrink-0">
                          {product.images?.[0] ? (
                            <img src={product.images[0]} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <BrandLogo decorative className="w-4/5 opacity-30" />
                            </div>
                          )}
                        </div>
                        <div>
                          <p className="text-white font-medium">{product.name}</p>
                          {product.strain_type && (
                            <p className="text-muted text-xs capitalize">{product.strain_type}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="p-4">
                      <Badge variant={product.category}>{product.category}</Badge>
                    </td>
                    <td className="p-4 text-right text-white">{formatZAR(product.price)}</td>
                    <td className="p-4 text-right">
                      <span className={product.stock_quantity === 0 ? 'text-red-400' : 'text-white'}>
                        {product.stock_quantity}
                      </span>
                      {product.product_variants?.length > 0 && (
                        <span className="block text-muted text-xs">
                          {product.product_variants.length} option{product.product_variants.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleAvailable(product)}
                        aria-pressed={product.is_available}
                        aria-label={`${product.name} on sale`}
                        className={`focus-ring rounded-lg w-11 h-11 inline-flex items-center justify-center transition-colors ${product.is_available ? 'text-green-400 hover:text-red-400' : 'text-muted hover:text-green-400'}`}
                      >
                        {product.is_available ? <ToggleRight size={22} /> : <ToggleLeft size={22} />}
                      </button>
                    </td>
                    <td className="p-4">
                      <div className="flex items-center justify-end gap-2">
                        {IN_STORE && (
                          <button type="button" onClick={() => setHistoryProduct(product)} aria-label={`Stock history for ${product.name}`}
                            className="focus-ring rounded-lg w-11 h-11 flex items-center justify-center text-muted hover:text-gold transition-colors">
                            <History size={16} />
                          </button>
                        )}
                        <button type="button" onClick={() => openEdit(product)} aria-label={`Edit ${product.name}`}
                          className="focus-ring rounded-lg w-11 h-11 flex items-center justify-center text-muted hover:text-gold transition-colors">
                          <Edit2 size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(product.id)}
                          disabled={deletingId === product.id}
                          aria-label={`Delete ${product.name}`}
                          className="focus-ring rounded-lg w-11 h-11 flex items-center justify-center text-muted hover:text-red-400 transition-colors disabled:opacity-50"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editProduct ? 'Edit Product' : 'Add Product'}
        size="lg"
      >
        <ProductForm product={editProduct} onClose={() => setModalOpen(false)} />
      </Modal>

      <Modal isOpen={!!historyProduct} onClose={() => setHistoryProduct(null)} title={historyProduct ? `Stock: ${historyProduct.name}` : 'Stock'} size="md">
        {historyProduct && <StockHistory product={historyProduct} />}
      </Modal>
    </AdminLayout>
  )
}
